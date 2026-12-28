import { LIST_LOOKUP, matchBook, type Book, type CatalogTitle } from "./book";
import { searchHoopla } from "./hoopla";

const MAX_SEARCHES = 3;
type Port = browser.runtime.Port;
interface Search {
  result: PromiseWithResolvers<CatalogTitle[]>;
  listeners: Set<Port>;
  neededByDetail: boolean;
  started: boolean;
}
const pending = new Map<string, Search>();
let active = 0;

// Firefox can unload the background page between visits.
async function sessionSearch(title: string) {
  const key = `search:${title}`;
  const cached = await browser.storage.session.get(key);
  if (cached[key]) return cached[key] as CatalogTitle[];

  const hits = await searchHoopla(title);
  // A full session cache must not hide a successful lookup.
  await browser.storage.session.set({ [key]: hits }).catch(() => {});
  return hits;
}

function startSearches() {
  for (const [title, search] of pending) {
    if (active >= MAX_SEARCHES) break;
    if (search.started) continue;
    search.started = true;
    active++;
    void sessionSearch(title)
      .then(search.result.resolve, search.result.reject)
      .finally(() => {
        pending.delete(title);
        active--;
        startSearches();
      });
  }
}

async function lookup(book: Book, port?: Port) {
  const { title } = book;
  let search = pending.get(title);
  if (!search) {
    search = {
      result: Promise.withResolvers<CatalogTitle[]>(),
      listeners: new Set(),
      neededByDetail: false,
      started: false,
    };
    pending.set(title, search);
  }
  if (port) {
    const job = search;
    job.listeners.add(port);
    port.onDisconnect.addListener(() => {
      job.listeners.delete(port);
      if (!job.started && !job.neededByDetail && !job.listeners.size) {
        pending.delete(title);
        job.result.resolve([]);
      }
    });
  } else {
    search.neededByDetail = true;
  }
  startSearches();
  return matchBook(book, await search.result.promise);
}

browser.runtime.onMessage.addListener((book: Book) => lookup(book));

browser.runtime.onConnect.addListener((port) => {
  if (port.name !== LIST_LOOKUP) return;
  let connected = true;
  port.onDisconnect.addListener(() => {
    connected = false;
  });
  port.onMessage.addListener(async (message) => {
    const titleId = await lookup(message as Book, port).catch(() => null);
    if (connected) port.postMessage({ titleId });
  });
});
