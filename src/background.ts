import { LIST_LOOKUP, normalizeTitle, type Book } from "./book";
import { cachedMatch, saveMatch } from "./cache";
import { HooplaHttpError, cooldownMs, searchFirstPage } from "./hoopla";
import { retrieveBook, type SearchResults } from "./retrieval";

const MAX_SEARCHES = 3;
const MIN_START_INTERVAL_MS = 500;
const COOLDOWN_KEY = "hooplaCooldownUntil";
type Port = browser.runtime.Port;
interface Search {
  title: string;
  result: PromiseWithResolvers<SearchResults | undefined>;
  listeners: Set<Port>;
  neededByDetail: boolean;
  started: boolean;
}
const pending = new Map<string, Search>();
let active = 0;
let nextStart = 0;
let timer: ReturnType<typeof setTimeout> | undefined;
let cooldownUntil = 0;
const cooldownReady = browser.storage.local
  .get(COOLDOWN_KEY)
  .then((stored) => {
    const expiration = stored[COOLDOWN_KEY];
    if (typeof expiration === "number" && Number.isFinite(expiration))
      cooldownUntil = expiration;
  })
  .catch(() => {});
let cooldownWrites = cooldownReady;

function rateLimit(error: HooplaHttpError) {
  const now = Date.now();
  const duration = cooldownMs(error.retryAfter, now);
  const expiration = Math.min(Number.MAX_SAFE_INTEGER, now + duration);
  if (expiration <= cooldownUntil || expiration <= now) return;
  cooldownUntil = expiration;
  cooldownWrites = cooldownWrites
    .then(() => browser.storage.local.set({ [COOLDOWN_KEY]: expiration }))
    .catch(() => {});
  for (const [key, job] of pending) {
    if (job.started) continue;
    pending.delete(key);
    job.result.reject(error);
  }
  clearTimeout(timer);
  timer = undefined;
}

function startSearches() {
  if (
    active >= MAX_SEARCHES ||
    timer !== undefined ||
    Date.now() < cooldownUntil
  )
    return;
  // A fallback joins the tail behind existing work. Later arrivals cannot
  // indefinitely postpone it, even while a tag list keeps loading.
  let next: [string, Search] | undefined;
  for (const entry of pending) {
    if (entry[1].started) continue;
    next = entry;
    break;
  }
  if (!next) return;
  const delay = nextStart - performance.now();
  if (delay > 0) {
    timer = setTimeout(() => {
      timer = undefined;
      startSearches();
    }, Math.ceil(delay));
    return;
  }
  const [key, search] = next;
  search.started = true;
  active++;
  const response = searchFirstPage(search.title);
  nextStart = performance.now() + MIN_START_INTERVAL_MS;
  void response
    .then(search.result.resolve, (error) => {
      if (error instanceof HooplaHttpError && error.status === 429)
        rateLimit(error);
      search.result.reject(error);
    })
    .finally(() => {
      pending.delete(key);
      active--;
      startSearches();
    });
  startSearches();
}

async function scheduledSearch(
  title: string,
  listener?: { port: Port; connected: boolean },
) {
  await cooldownReady;
  if (listener && !listener.connected) return;
  if (Date.now() < cooldownUntil) throw new HooplaHttpError(429, null);
  const key = normalizeTitle(title);
  let search = pending.get(key);
  if (!search) {
    search = {
      title,
      result: Promise.withResolvers<SearchResults | undefined>(),
      listeners: new Set(),
      neededByDetail: false,
      started: false,
    };
    pending.set(key, search);
  }
  if (listener) {
    const { port } = listener;
    const job = search;
    job.listeners.add(port);
    port.onDisconnect.addListener(() => {
      job.listeners.delete(port);
      if (
        pending.get(key) === job &&
        !job.started &&
        !job.neededByDetail &&
        !job.listeners.size
      ) {
        pending.delete(key);
        job.result.resolve(undefined);
        if (pending.size === active) {
          clearTimeout(timer);
          timer = undefined;
        }
      }
    });
  } else {
    search.neededByDetail = true;
  }
  startSearches();
  return search.result.promise;
}

async function lookup(
  book: Book,
  listener?: { port: Port; connected: boolean },
  retry = false,
) {
  if (!retry) {
    const cached = await cachedMatch(book);
    if (cached !== undefined) return cached;
  }
  const result = await retrieveBook(book, (title) =>
    scheduledSearch(title, listener),
  );
  if (result === undefined || (listener && !listener.connected)) return null;
  const link = result && { titleId: result.titleId, formats: result.formats };
  await saveMatch(book, link);
  return link;
}

function lookupError(error: unknown) {
  if (error instanceof HooplaHttpError && error.status === 429)
    return { rateLimited: true };
  throw error;
}

browser.runtime.onMessage.addListener(
  (message: Book | { cacheOnly: Book } | { retry: Book }) => {
    if ("cacheOnly" in message)
      return cachedMatch(message.cacheOnly).then((match) => ({ match }));
    if ("retry" in message)
      return lookup(message.retry, undefined, true).catch(lookupError);
    return lookup(message).catch(lookupError);
  },
);

browser.runtime.onConnect.addListener((port) => {
  if (port.name !== LIST_LOOKUP) return;
  const listener = { port, connected: true };
  port.onDisconnect.addListener(() => {
    listener.connected = false;
  });
  port.onMessage.addListener(async (message) => {
    const { book, retry } = message as { book: Book; retry: boolean };
    const response = await lookup(book, listener, retry).then(
      (match) => ({ match }),
      (error) =>
        error instanceof HooplaHttpError && error.status === 429
          ? { rateLimited: true }
          : { failed: true },
    );
    if (listener.connected) port.postMessage(response);
  });
});
