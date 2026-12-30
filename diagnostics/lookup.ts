import { setTimeout as wait } from "node:timers/promises";
import {
  evaluateMatches,
  normalizeAuthor,
  normalizeTitle,
} from "../src/book.ts";
import {
  HooplaHttpError,
  hooplaTitleUrl,
  searchPage,
  searchRequest,
} from "../src/hoopla.ts";
import type { BenchmarkBook } from "./benchmark.ts";

const maxRetries = 2;
const maxBackoffMs = 30000;

function retryDelayMs(header: string | null, retry: number) {
  const requested =
    header && /^\d+$/.test(header)
      ? Number(header) * 1000
      : header
        ? Date.parse(header) - Date.now()
        : 0;
  return Math.max(1000 * 2 ** retry, requested || 0);
}

function describeError(error: unknown) {
  if (error instanceof HooplaHttpError) return error.message;
  if (error instanceof SyntaxError) return "Invalid JSON";
  if (error instanceof Error && error.name === "TimeoutError")
    return "Request timeout";
  if (error instanceof TypeError) return "Network error";
  return "Invalid Hoopla response";
}

async function requestPage(request: ReturnType<typeof searchRequest>) {
  const attempts: {
    durationMs: number;
    error?: string;
    retryDelayMs?: number;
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
      if (
        !(error instanceof HooplaHttpError) ||
        error.status !== 429 ||
        attempts.length > maxRetries
      )
        return { page: null, attempts, error: attempt.error };
      const delayMs = retryDelayMs(error.retryAfter, attempts.length - 1);
      if (delayMs > maxBackoffMs)
        return { page: null, attempts, error: attempt.error };
      attempts[attempts.length - 1].retryDelayMs = delayMs;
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
  if (
    matchingTitles.some(
      (candidate) => candidate.formatMatches && candidate.authorMatches,
    )
  )
    return "Undetermined";
  if (found > returned) return "Pagination limitation";
  if (!matchingTitles.length) {
    if (
      decisions.some(
        (candidate) => candidate.authorMatches && candidate.formatMatches,
      )
    )
      return "Title matching rejection";
    return "Search results returned but no matching title";
  }
  if (
    matchingTitles.every(
      (candidate) => candidate.authorMatches && !candidate.formatMatches,
    )
  )
    return "Format rejection";
  if (
    matchingTitles.every(
      (candidate) => candidate.formatMatches && !candidate.authorMatches,
    )
  )
    return "Author matching rejection";
  return "Undetermined";
}

export async function diagnose(book: BenchmarkBook) {
  const started = performance.now();
  const request = searchRequest(book.title);
  const { page, attempts, error } = await requestPage(request);
  const { selected, decisions } = evaluateMatches(book, page?.titles ?? []);
  const failure = selected
    ? null
    : page
      ? classify(decisions, page.returned, page.found)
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
    normalizedTitle: normalizeTitle(book.title),
    normalizedAuthor: normalizeAuthor(book.author),
    request,
    attempts,
    found: page?.found ?? null,
    returned: page?.returned ?? null,
    candidates: decisions,
    excluded: page?.excluded ?? [],
    selected,
    url: selected ? hooplaTitleUrl(selected.titleId) : null,
    result: error ? "error" : selected ? "available" : "not found",
    failure,
    details,
    durationMs: Math.round(performance.now() - started),
  };
}
export type Diagnostic = Awaited<ReturnType<typeof diagnose>>;
