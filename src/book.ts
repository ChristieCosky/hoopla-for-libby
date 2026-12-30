export const LIST_LOOKUP = "hoopla-list";

export interface Book {
  title: string;
  author: string;
  format: "EBOOK" | "AUDIOBOOK";
}

export interface CatalogTitle extends Book {
  titleId: string;
}

export function normalizeTitle(text: string) {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[’'.]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
}

function mainTitle(title: string) {
  return normalizeTitle(title.split(/:|[—–]|\s-\s/)[0]);
}

export function normalizeAuthor(name: string) {
  return normalizeTitle(name)
    .replace(/^(?:dr|doctor|prof|professor) /, "")
    .replace(/ (?:m ?d|ph ?d|edd|psyd|dds|rn)$/, "");
}

export function lookupKey(book: Book) {
  return JSON.stringify([
    normalizeTitle(book.title),
    normalizeAuthor(book.author),
    book.format,
  ]);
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

function selectMatch(book: Book, hits: CatalogTitle[]) {
  const title = normalizeTitle(book.title);
  const author = normalizeAuthor(book.author);
  const main = mainTitle(book.title);
  const candidates = hits.map((hit) => {
    const normalizedTitle = normalizeTitle(hit.title);
    const normalizedAuthor = normalizeAuthor(hit.author);
    const authorMatches = !!author && sameAuthor(author, normalizedAuthor);
    const formatMatches = hit.format === book.format;
    const exact = !!title && normalizedTitle === title;
    const subtitle =
      !exact &&
      !!main &&
      mainTitle(hit.title) === main &&
      (title === main || normalizedTitle === main);
    return {
      hit,
      normalizedTitle,
      normalizedAuthor,
      authorMatches,
      formatMatches,
      titleMatch: exact ? "exact" : subtitle ? "subtitle" : null,
    };
  });
  const eligible = candidates.filter(
    (candidate) => candidate.authorMatches && candidate.formatMatches,
  );
  const exact = eligible.filter(
    (candidate) => candidate.titleMatch === "exact",
  );
  // Only drop a subtitle when one side is the complete main title.
  const matches = exact.length
    ? exact
    : eligible.filter((candidate) => candidate.titleMatch === "subtitle");
  const ids = new Set(matches.map((candidate) => candidate.hit.titleId));
  const selected = ids.size === 1 ? matches[0].hit : null;
  return { selected, matches, candidates };
}

export function evaluateMatches(book: Book, hits: CatalogTitle[]) {
  const { selected, matches, candidates } = selectMatch(book, hits);
  const decisions = candidates.map((candidate) => {
    const reasons = [];
    if (!candidate.formatMatches) reasons.push("format");
    if (!candidate.authorMatches) reasons.push("author");
    if (!candidate.titleMatch) reasons.push("title");
    if (!reasons.length && !matches.includes(candidate))
      reasons.push("exact title preferred");
    if (!reasons.length && !selected) reasons.push("multiple distinct IDs");
    return { ...candidate, reasons };
  });
  return { selected, decisions };
}

export function matchBook(book: Book, hits: CatalogTitle[]): string | null {
  return selectMatch(book, hits).selected?.titleId ?? null;
}
