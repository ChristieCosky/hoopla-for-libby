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

// Only publication phrases at the end of a title can be removed.
const editionQualifier =
  /(?:[\s,:;–—-]+|(?=[(\[]))([(\[]?)((?:updated|revised(?:[\s-]+(?:and|&)[\s-]+updated)?|expanded|second|third|2nd|3rd)[\s-]+edition|with[\s-]+a[\s-]+new[\s-]+(?:preface|foreword|introduction))([)\]]?)[.!?,;:\s]*$/i;
const closingBracket: Record<string, string> = { "(": ")", "[": "]", "": "" };

export function parseTitle(title: string) {
  const normalizedTitle = normalizeTitle(title);
  const editionQualifiers: string[] = [];
  let text = title.normalize("NFKC").trim();
  for (
    let suffix = editionQualifier.exec(text);
    suffix;
    suffix = editionQualifier.exec(text)
  ) {
    const [, opening, phrase, closing] = suffix;
    if (closingBracket[opening] !== closing) break;
    const prefix = text.slice(0, suffix.index).trim();
    if (!normalizeTitle(prefix)) break;
    editionQualifiers.unshift(normalizeTitle(phrase));
    text = prefix;
  }
  const editionTitle = normalizeTitle(text);
  const parenthetical = /\(([^()]+)\)[.!?,;\s]*$/.exec(text);
  const prefix = parenthetical && text.slice(0, parenthetical.index);
  const parentheticalExtension =
    parenthetical && prefix && normalizeTitle(prefix)
      ? normalizeTitle(parenthetical[1])
      : null;
  const base = parentheticalExtension && prefix ? prefix : text;
  const mainTitle = normalizeTitle(base.split(/:|[—–]|\s-\s/)[0]);
  return {
    normalizedTitle,
    editionTitle,
    mainTitle,
    editionQualifiers,
    parentheticalExtension,
  };
}

type ParsedTitle = ReturnType<typeof parseTitle>;
const titleRank = { exact: 0, edition: 1, subtitle: 2 } as const;
type TitleMatch = keyof typeof titleRank;

// Descriptive phrases such as "An Analysis of Human Behavior" are ordinary subtitles.
function isDerivative(extension: string) {
  return (
    /\b(?:study guide|key takeaways|companion (?:book|guide|volume)|workbook for)\b/.test(
      extension,
    ) ||
    /^(?:(?:a|an|the) )?(?:(?:official|unofficial|complete|illustrated|practical) )?(?:summary|summaries|workbook|companion|book summary|chapter summaries|analysis and summary|summary and analysis)\b/.test(
      extension,
    ) ||
    /\b(?:summary|workbook|companion)$/.test(extension)
  );
}

function titleConfidence(
  first: ParsedTitle,
  second: ParsedTitle,
): TitleMatch | null {
  if (!first.normalizedTitle || !second.normalizedTitle) return null;
  if (first.normalizedTitle === second.normalizedTitle) return "exact";
  if (first.editionTitle === second.editionTitle) return "edition";
  // A relaxed match needs one complete main title, even after removing editions.
  const longer =
    first.editionTitle === second.mainTitle
      ? second
      : second.editionTitle === first.mainTitle
        ? first
        : null;
  if (!longer) return null;
  const extension = longer.editionTitle.slice(longer.mainTitle.length).trim();
  if (
    isDerivative(extension) ||
    /^(?:vol(?:ume)?|book|part|series|season|no|number)\s+\w/.test(extension) ||
    /^(?:v|vol|book|part)\s*\d+\b/.test(extension) ||
    /^(?:\d+|[ivxlcdm]+)$/.test(extension)
  )
    return null;
  return "subtitle";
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

export function authorNames(credit: string) {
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
    // A comma between two complete names separates coauthors. Invert only
    // a single surname or a surname with a recognizable leading particle.
    if (authors.length === 2) {
      const [surname, given] = authors;
      const surnameOnly =
        /^(?:(?:van|von|de|del|da|di|la|le|der|den|du)\s+)*\S+$/i.test(surname);
      if (surnameOnly && !isCredential(surname) && !isCredential(given)) {
        const [name, ...credentials] = given.split(", ");
        return [[name + " " + surname, ...credentials].join(", ")];
      }
    }
    return authors;
  });
  const completeCredit = names.length === 1 && !/[,;&]|\band\b/i.test(credit);
  return names.map((name) => ({
    name,
    normalized: normalizeAuthor(name),
    completeCredit,
  }));
}

export function lookupKey(book: Book) {
  const title = parseTitle(book.title);
  return JSON.stringify([
    title.normalizedTitle,
    title.editionTitle,
    title.mainTitle,
    title.parentheticalExtension,
    authorNames(book.author).map(({ normalized, completeCredit }) => ({
      normalized,
      fragment: !normalized.includes(" ") && !completeCredit,
    })),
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
  const matchingAuthors = authors.filter(({ normalized, completeCredit }) => {
    if (!normalized) return false;
    if (!normalized.includes(" ")) {
      return (
        completeCredit &&
        credited[0]?.completeCredit &&
        normalized === credited[0].normalized
      );
    }
    return credited.some((candidate) =>
      sameAuthor(normalized, candidate.normalized),
    );
  });
  return { credited, matchingAuthors };
}

function assessCandidates(book: Book, hits: CatalogTitle[]) {
  const authors = authorNames(book.author);
  const title = parseTitle(book.title);
  const candidates = hits.map((hit) => {
    const { credited, matchingAuthors } = compareCredits(authors, hit.author);
    const candidateTitle = parseTitle(hit.title);
    const titleMatch = titleConfidence(title, candidateTitle);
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
      ...candidateTitle,
      normalizedAuthor: normalizeAuthor(hit.author),
      reasons,
    };
  });
  return { authors, title, candidates };
}

type Candidate = ReturnType<typeof assessCandidates>["candidates"][number];
type QualifyingCandidate = Candidate & { titleMatch: TitleMatch };

function compareMatches(a: QualifyingCandidate, b: QualifyingCandidate) {
  if (a.hit.format !== b.hit.format) return a.hit.format === "EBOOK" ? -1 : 1;
  if (a.titleMatch !== b.titleMatch)
    return titleRank[a.titleMatch] - titleRank[b.titleMatch];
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
    .filter(
      (candidate): candidate is QualifyingCandidate =>
        !candidate.reasons.length && candidate.titleMatch !== null,
    )
    .sort(compareMatches);
  if (!qualifying.length) return null;
  const unique = new Map<string, QualifyingCandidate>();
  for (const candidate of qualifying) {
    if (!unique.has(candidate.hit.titleId))
      unique.set(candidate.hit.titleId, candidate);
  }
  const ranked = [...unique.values()];
  const matches = ranked.map((candidate) => candidate.hit);
  const preferred = matches[0];
  const formats = [...new Set(matches.map((hit) => hit.format))];
  const preference = [preferred.format, ranked[0].titleMatch + " title match"];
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
  const { authors, title, candidates } = assessCandidates(book, hits);
  return {
    authors,
    title,
    decisions: candidates,
    match: selectPreferred(candidates),
  };
}

export function matchBook(book: Book, hits: CatalogTitle[]) {
  return evaluateMatches(book, hits).match;
}
