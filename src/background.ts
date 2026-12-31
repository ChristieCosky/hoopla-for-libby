import {
  LIST_LOOKUP,
  normalizeTitle,
  type Book,
  type CatalogTitle,
} from "./book";
import { cachedMatch, saveMatch } from "./cache";
import { searchHoopla } from "./hoopla";
import { retrieveBook } from "./retrieval";

const MAX_SEARCHES = 3;
type Port = browser.runtime.Port;
interface Search {
  title: string;
  result: PromiseWithResolvers<CatalogTitle[]>;
  listeners: Set<Port>;
  neededByDetail: boolean;
  started: boolean;
}
const pending = new Map<string, Search>();
let active = 0;

function startSearches() {
  for (const [key, search] of pending) {
    if (active >= MAX_SEARCHES) break;
    if (search.started) continue;
    search.started = true;
    active++;
    void searchHoopla(search.title)
      .then(search.result.resolve, search.result.reject)
      .finally(() => {
        pending.delete(key);
        active--;
        startSearches();
      });
  }
}

async function scheduledSearch(
  title: string,
  listener?: { port: Port; connected: boolean },
) {
  if (listener && !listener.connected) return;
  const key = normalizeTitle(title);
  let search = pending.get(key);
  if (!search) {
    search = {
      title,
      result: Promise.withResolvers<CatalogTitle[]>(),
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
      if (!job.started && !job.neededByDetail && !job.listeners.size) {
        pending.delete(key);
        job.result.resolve([]);
      }
    });
  } else {
    search.neededByDetail = true;
  }
  startSearches();
  const hits = await search.result.promise;
  if (search.started) return hits;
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
  if (result === undefined) return null;
  const link = result && { titleId: result.titleId, formats: result.formats };
  await saveMatch(book, link);
  return link;
}

browser.runtime.onMessage.addListener(
  (message: Book | { cacheOnly: Book } | { retry: Book }) => {
    if ("cacheOnly" in message)
      return cachedMatch(message.cacheOnly).then((match) => ({ match }));
    if ("retry" in message) return lookup(message.retry, undefined, true);
    return lookup(message);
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
    const match = await lookup(book, listener, retry).catch(() => undefined);
    if (listener.connected)
      port.postMessage(match === undefined ? { failed: true } : { match });
  });
});
