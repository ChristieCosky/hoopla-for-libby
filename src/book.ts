export const LIST_LOOKUP = "hoopla-list";

export interface Book {
  title: string;
  author: string;
  format: "EBOOK" | "AUDIOBOOK";
}

export interface CatalogTitle extends Book {
  titleId: string;
}

function normalize(text: string) {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[’'.]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function mainTitle(title: string) {
  return normalize(title.split(/:|[—–]|\s-\s/)[0]);
}

function normalizeAuthor(name: string) {
  return normalize(name)
    .replace(/^(?:dr|doctor|prof|professor) /, "")
    .replace(/ (?:m ?d|ph ?d|edd|psyd|dds|rn)$/, "");
}

function sameAuthor(first: string, second: string) {
  if (first === second) return true;
  // Allow an omitted middle initial, but keep conflicting initials distinct.
  const middleInitial = /^(.+) \p{L} (\S+)$/u;
  return (
    first.replace(middleInitial, "$1 $2") === second ||
    second.replace(middleInitial, "$1 $2") === first
  );
}

export function matchBook(book: Book, hits: CatalogTitle[]): string | null {
  const title = normalize(book.title);
  const author = normalizeAuthor(book.author);
  const main = mainTitle(book.title);
  if (!title || !author) return null;

  const candidates = hits.filter(
    (hit) =>
      hit.format === book.format &&
      sameAuthor(author, normalizeAuthor(hit.author)),
  );
  const exact = candidates.filter((hit) => normalize(hit.title) === title);
  // Only drop a subtitle when one side is the complete main title.
  const matches =
    exact.length || !main
      ? exact
      : candidates.filter(
          (hit) =>
            mainTitle(hit.title) === main &&
            (title === main || normalize(hit.title) === main),
        );
  const ids = new Set(matches.map((hit) => hit.titleId));
  return ids.size === 1 ? matches[0].titleId : null;
}
