import { setTimeout as wait } from "node:timers/promises";
import { evaluateMatches, normalizeAuthor } from "../src/book.ts";
import {
  HooplaHttpError,
  searchPage,
  searchRequest,
  retryAfterMs,
  cooldownMs,
} from "../src/hoopla.ts";
import { retrieveBook } from "../src/retrieval.ts";
import type { BenchmarkBook } from "./benchmark.ts";

const maxRetries = 2;
export const benchmarkDelayMs = 2000;
const maxBackoffMs = 30000;

function describeError(error: unknown) {
  if (error instanceof HooplaHttpError) return error.message;
  if (error instanceof SyntaxError) return "Invalid JSON";
  if (error instanceof Error && error.name === "TimeoutError")
    return "Request timeout";
  if (error instanceof TypeError) return "Network error";
  return "Invalid Hoopla response";
}

export async function requestPage(
  request: ReturnType<typeof searchRequest>,
  limits: { attempts: number; minimumDelayMs: number; production?: boolean } = {
    attempts: maxRetries + 1,
    minimumDelayMs: 0,
  },
) {
  const attempts: {
    durationMs: number;
    error?: string;
    retryDelayMs?: number;
    retryAfterMs?: number;
    cooldownMs?: number;
    stopReason?: string;
  }[] = [];
  for (;;) {
    const started = performance.now();
    try {
      const page = await searchPage(request);
      attempts.push({ durationMs: Math.round(performance.now() - started) });
      return { page, attempts, error: null };
    } catch (error) {
      const attempt = {
        durationMs: Math.round(performance.now() - started),
        error: describeError(error),
      };
      attempts.push(attempt);
      if (!(error instanceof HooplaHttpError) || error.status !== 429)
        return { page: null, attempts, error: attempt.error };
      const event = attempts[attempts.length - 1];
      event.retryAfterMs = retryAfterMs(error.retryAfter);
      if (limits.production) {
        event.cooldownMs = cooldownMs(error.retryAfter);
        event.stopReason = "Rate limiting";
        return { page: null, attempts, error: attempt.error };
      }
      const delayMs = Math.max(
        limits.minimumDelayMs,
        1000 * 2 ** (attempts.length - 1),
        event.retryAfterMs ?? 0,
      );
      if (delayMs > maxBackoffMs || attempts.length >= limits.attempts) {
        event.stopReason =
          delayMs > maxBackoffMs
            ? "Cooldown exceeds 30 seconds"
            : "Rate limiting";
        return { page: null, attempts, error: attempt.error };
      }
      event.retryDelayMs = delayMs;
      await wait(delayMs);
    }
  }
}

function classify(
  decisions: ReturnType<typeof evaluateMatches>["decisions"],
  returned: number,
  found: number,
) {
  if (!returned) return "No search results returned";
  const matchingTitles = decisions.filter((candidate) => candidate.titleMatch);
  if (found > returned) return "No qualifying match in retrieved candidates";
  if (!matchingTitles.length) {
    if (decisions.some((candidate) => candidate.authorMatches))
      return "Title matching rejection";
    return "Search results returned but no matching title";
  }
  if (matchingTitles.every((candidate) => !candidate.authorMatches))
    return "Author matching rejection";
  return "Undetermined";
}

export function assessLookup(
  book: BenchmarkBook,
  { page, attempts, error }: Awaited<ReturnType<typeof requestPage>>,
  capturedResult: string | null = null,
  request = searchRequest(book.title),
) {
  const { authors, title, match, decisions } = evaluateMatches(
    book,
    page?.titles ?? [],
  );
  const selected = match?.preferred ?? null;
  const failure = selected
    ? null
    : page
      ? classify(decisions, page.returned, page.found)
      : attempts.at(-1)?.stopReason
        ? "Rate limiting"
        : "API or network error";
  let details = error ?? "";
  if (page && !selected) {
    const reasons = [...decisions, ...page.excluded].flatMap(
      (candidate) => candidate.reasons,
    );
    details = [
      `Returned ${page.returned} of ${page.found}`,
      ...new Set(reasons),
    ].join(". ");
  }
  return {
    book,
    ...title,
    normalizedAuthor: normalizeAuthor(book.author),
    request,
    capturedResult,
    authors,
    match,
    attempts,
    found: page?.found ?? null,
    returned: page?.returned ?? null,
    additionalResults: page
      ? page.found >
        request.variables.criteria.pagination.page *
          request.variables.criteria.pagination.pageSize
      : null,
    knownFormatFound:
      book.knownFormat && book.knownFormat !== "none" && page
        ? !!match?.formats.includes(book.knownFormat)
        : null,
    candidates: decisions,
    excluded: page?.excluded ?? [],
    selected,
    url: match?.url ?? null,
    result: error ? "error" : selected ? "available" : "not found",
    failure,
    details,
  };
}

type PageRecord = ReturnType<typeof assessLookup> & { durationMs: number };
export type Diagnostic = PageRecord & {
  initial?: PageRecord;
  fallbackReason?: string;
  requestCount?: number;
  retrievalEvidence?: string;
};

export async function diagnose(
  book: BenchmarkBook,
  options: { production?: boolean; delayMs?: number } = {},
): Promise<Diagnostic> {
  const started = performance.now();
  const delayMs = options.delayMs ?? benchmarkDelayMs;
  const pages: PageRecord[] = [];
  let fallbackReason = "initial request failed";
  async function search(title: string) {
    if (pages.length) await wait(delayMs);
    const request = searchRequest(title);
    const pageStart = performance.now();
    const response = await requestPage(request, {
      attempts: options.production ? 1 : maxRetries + 1,
      production: options.production,
      minimumDelayMs: options.delayMs ?? 0,
    });
    pages.push({
      ...assessLookup(book, response, null, request),
      durationMs: Math.round(performance.now() - pageStart),
    });
    return response.page ?? undefined;
  }
  if (options.production) {
    await retrieveBook(book, search, (reason) => {
      fallbackReason = reason;
    });
  } else {
    await search(book.title);
    fallbackReason = "baseline mode";
  }
  const final = pages[pages.length - 1];
  return {
    ...final,
    initial: pages.length === 2 ? pages[0] : undefined,
    fallbackReason,
    requestCount: pages.reduce(
      (count, page) => count + page.attempts.length,
      0,
    ),
    durationMs: Math.round(performance.now() - started),
  };
}
