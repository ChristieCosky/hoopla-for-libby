import {
  authorNames,
  matchBook,
  normalizeTitle,
  parseTitle,
  type Book,
  type CatalogTitle,
} from "./book.ts";

export function queryVariants(book: Book) {
  const main = parseTitle(book.title).mainTitle;
  const author = authorNames(book.author)[0]?.name;
  return {
    original: book.title,
    "main-author": main && author ? `${main} ${author}` : "",
    main,
    "full-author": author ? `${book.title} ${author}` : "",
  };
}

type ScheduledSearch = (title: string) => Promise<CatalogTitle[] | undefined>;

// The caller owns scheduling and cancellation. An abandoned search returns
// undefined, so an unfinished lookup cannot become a cached miss.
export async function retrieveBook(
  book: Book,
  search: ScheduledSearch,
  fallback?: (book: Book) => string,
) {
  const hits = await search(book.title);
  if (!hits) return undefined;
  const match = matchBook(book, hits);
  if (match || !fallback) return match;
  const alternative = fallback(book);
  const key = normalizeTitle(alternative);
  if (!key || key === normalizeTitle(book.title)) return null;
  const retry = await search(alternative);
  return retry ? matchBook(book, retry) : undefined;
}
