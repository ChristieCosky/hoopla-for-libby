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

const credential = /(?:^| )(?:m ?d|ph ?d|edd|psyd|dds|rn)$/;

function isCredential(part: string) {
  const normalized = normalizeTitle(part);
  return !!normalized && normalized.replace(credential, "") === "";
}

export function normalizeAuthor(name: string) {
  return normalizeTitle(name)
    .replace(/^(?:dr|doctor|prof|professor) /, "")
    .replace(credential, "");
}

export interface MatchLink {
  titleId: string;
  formats: Book["format"][];
}

export interface BookMatch extends MatchLink {
  matches: CatalogTitle[];
  preferred: CatalogTitle;
  url: string;
  preference: string;
}

export function hooplaTitleUrl(titleId: string) {
  return `https://www.hoopladigital.com/title/${titleId}`;
}

function authorNames(credit: string) {
  const names = credit.split(/\s*(?:;|&|\band\b)\s*/i).flatMap((group) => {
    const parts = group
      .split(",")
      .map((part) => part.trim())
      .filter(Boolean);
    const authors: string[] = [];
    for (const part of parts) {
      // Credentials belong to the preceding credit, including dotted initials.
      if (authors.length && isCredential(part)) {
        authors[authors.length - 1] += ", " + part;
      } else {
        authors.push(part);
      }
    }
    // A lone pair of single names is conventionally surname, given name.
    if (
      authors.length === 2 &&
      !/\s/.test(authors[0]) &&
      /^\S+(?:\s+\p{L}\.?)?$/u.test(authors[1])
    ) {
      return [authors[1] + " " + authors[0]];
    }
    return authors;
  });
  return names.map((name) => ({ name, normalized: normalizeAuthor(name) }));
}

export function lookupKey(book: Book) {
  return JSON.stringify([
    normalizeTitle(book.title),
    mainTitle(book.title),
    authorNames(book.author).map((author) => author.normalized),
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

function compareCredits(
  authors: ReturnType<typeof authorNames>,
  credit: string,
) {
  const credited = authorNames(credit);
  const matchingAuthors = authors.filter(
    (author) =>
      author.normalized.includes(" ") &&
      credited.some((candidate) =>
        sameAuthor(author.normalized, candidate.normalized),
      ),
  );
  return { credited, matchingAuthors };
}

function titleConfidence(title: string, main: string, hit: CatalogTitle) {
  const normalized = normalizeTitle(hit.title);
  if (title && normalized === title) return "exact";
  // Only drop a subtitle when one side is the complete main title.
  if (
    !main ||
    mainTitle(hit.title) !== main ||
    (title !== main && normalized !== main)
  )
    return null;
  const subtitle = title === main ? normalized : title;
  if (
    /\b(?:summary|summaries|study guide|companion|workbook|analysis|review|key takeaways)\b/.test(
      subtitle.slice(main.length),
    )
  )
    return null;
  return "subtitle";
}

function assessCandidates(book: Book, hits: CatalogTitle[]) {
  const authors = authorNames(book.author);
  const title = normalizeTitle(book.title);
  const main = mainTitle(book.title);
  const candidates = hits.map((hit) => {
    const { credited, matchingAuthors } = compareCredits(authors, hit.author);
    const titleMatch = titleConfidence(title, main, hit);
    const reasons: string[] = [];
    if (hit.format !== "EBOOK" && hit.format !== "AUDIOBOOK")
      reasons.push("unsupported format");
    if (!matchingAuthors.length) reasons.push("author");
    if (!titleMatch) reasons.push("title");
    return {
      hit,
      credited,
      matchingAuthors,
      authorMatches: matchingAuthors.length > 0,
      titleMatch,
      normalizedTitle: normalizeTitle(hit.title),
      normalizedAuthor: normalizeAuthor(hit.author),
      reasons,
    };
  });
  return { authors, candidates };
}

type Candidate = ReturnType<typeof assessCandidates>["candidates"][number];

function compareMatches(a: Candidate, b: Candidate) {
  if (a.hit.format !== b.hit.format) return a.hit.format === "EBOOK" ? -1 : 1;
  if (a.titleMatch !== b.titleMatch) return a.titleMatch === "exact" ? -1 : 1;
  // IDs are opaque strings. Use their lexical order solely for reproducibility.
  if (a.hit.titleId !== b.hit.titleId)
    return a.hit.titleId < b.hit.titleId ? -1 : 1;
  return (
    a.hit.title.localeCompare(b.hit.title) ||
    a.hit.author.localeCompare(b.hit.author)
  );
}

function selectPreferred(candidates: Candidate[]): BookMatch | null {
  const qualifying = candidates
    .filter((candidate) => !candidate.reasons.length)
    .sort(compareMatches);
  if (!qualifying.length) return null;
  const unique = new Map<string, Candidate>();
  for (const candidate of qualifying) {
    if (!unique.has(candidate.hit.titleId))
      unique.set(candidate.hit.titleId, candidate);
  }
  const ranked = [...unique.values()];
  const matches = ranked.map((candidate) => candidate.hit);
  const preferred = matches[0];
  const formats = [...new Set(matches.map((hit) => hit.format))];
  const preference = [preferred.format, ranked[0].titleMatch + " title"];
  if (formats.length === 2) preference.push("ebook preferred");
  if (
    ranked[1]?.hit.format === preferred.format &&
    ranked[1].titleMatch === ranked[0].titleMatch
  )
    preference.push("lexical ID order");
  return {
    matches,
    formats,
    preferred,
    titleId: preferred.titleId,
    url: hooplaTitleUrl(preferred.titleId),
    preference: preference.join(", "),
  };
}

export function evaluateMatches(book: Book, hits: CatalogTitle[]) {
  const { authors, candidates } = assessCandidates(book, hits);
  return { authors, decisions: candidates, match: selectPreferred(candidates) };
}

export function matchBook(book: Book, hits: CatalogTitle[]) {
  return evaluateMatches(book, hits).match;
}
