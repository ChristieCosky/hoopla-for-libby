import { matchBook, type Book, type CatalogTitle } from "./book";
import { readEbookPage, searchHoopla } from "./hoopla";

// FilterSearch omits this ebook even across all pages. The reference identifies
// which public page to verify, and never establishes availability by itself.
const unindexedEbook: CatalogTitle = {
  title: "The Happiness Trap",
  author: "Dr. Russ Harris",
  format: "EBOOK",
  titleId: "17174614",
};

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
  const hits = await search;
  const match = matchBook(book, hits);
  if (match || !matchBook(book, [unindexedEbook])) return match;
  if (matchBook(book, [...hits, unindexedEbook]) !== unindexedEbook.titleId)
    return null;

  const verified = await readEbookPage(unindexedEbook.titleId);
  return verified ? matchBook(book, [verified]) : null;
});
