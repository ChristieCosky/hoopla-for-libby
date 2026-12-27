import { matchBook, type Book, type CatalogTitle } from "./book";
import { searchHoopla } from "./hoopla";

const pending = new Map<string, Promise<CatalogTitle[]>>();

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

browser.runtime.onMessage.addListener(async (book: Book) => {
  let search = pending.get(book.title);
  if (!search) {
    search = sessionSearch(book.title).finally(() =>
      pending.delete(book.title),
    );
    pending.set(book.title, search);
  }
  return matchBook(book, await search);
});
