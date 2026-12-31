import {
  authorNames,
  matchBook,
  normalizeTitle,
  parseTitle,
  type Book,
  type CatalogTitle,
} from "./book.ts";

export function queryVariants(
  book: Book,
  main = parseTitle(book.title).mainTitle,
) {
  const author = authorNames(book.author)[0]?.name;
  return {
    original: book.title,
    "main-author": main && author ? `${main} ${author}` : "",
    main,
    "full-author": author ? `${book.title} ${author}` : "",
  };
}

export interface SearchResults {
  titles: CatalogTitle[];
  found: number;
  returned: number;
}

export function fallbackDecision(book: Book, initial: SearchResults) {
  const title = parseTitle(book.title);
  const reason = title.editionQualifiers.length
    ? "edition qualifier"
    : title.parentheticalExtension
      ? "parenthetical extension"
      : title.mainTitle && title.mainTitle !== title.editionTitle
        ? "subtitle"
        : initial.found > initial.returned
          ? "additional results"
          : null;
  if (!reason) return { reason: "simple title with complete results" };
  const query = queryVariants(book, title.mainTitle)["main-author"];
  const key = normalizeTitle(query);
  if (!key || key === normalizeTitle(book.title))
    return { reason: "no distinct query" };
  return { reason, query };
}

type ScheduledSearch = (
  title: string,
  stage: "initial" | "fallback",
) => Promise<SearchResults | undefined>;

// Undefined means the consumer disconnected. Only a completed search can
// produce a cacheable null, and transport errors propagate to the caller.
export async function retrieveBook(
  book: Book,
  search: ScheduledSearch,
  onDecision?: (reason: string) => void,
) {
  const initial = await search(book.title, "initial");
  if (!initial) return undefined;
  const match = matchBook(book, initial.titles);
  if (match) {
    onDecision?.("initial match");
    return match;
  }
  const decision = fallbackDecision(book, initial);
  onDecision?.(decision.reason);
  if (!decision.query) return null;
  const fallback = await search(decision.query, "fallback");
  return fallback ? matchBook(book, fallback.titles) : undefined;
}
