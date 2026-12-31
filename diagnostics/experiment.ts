import { setTimeout as wait } from "node:timers/promises";
import { normalizeTitle } from "../src/book.ts";
import { searchRequest } from "../src/hoopla.ts";
import { queryVariants } from "../src/retrieval.ts";
import type { BenchmarkBook } from "./benchmark.ts";
import { assessLookup, requestPage, type Diagnostic } from "./lookup.ts";

export const strategies = [
  "original",
  "main-author",
  "main",
  "full-author",
  "pages",
] as const;
export type Strategy = (typeof strategies)[number];
const maxRequests = 5;
const minimumDelayMs = 2000;
const lastPage = 3;

interface ExperimentOptions {
  strategies: Strategy[];
  compare?: boolean;
  baseline?: Diagnostic;
  budget?: number;
}

function searchPlan(book: BenchmarkBook, selected: Strategy[]) {
  const queries = queryVariants(book);
  const seen = new Set<string>();
  const plan: { strategy: Strategy; query: string; page: number }[] = [];
  for (const strategy of strategies) {
    if (
      !selected.includes(strategy) &&
      !(strategy === "original" && selected.includes("pages"))
    )
      continue;
    if (strategy === "pages") {
      for (let page = 2; page <= lastPage; page++)
        plan.push({ strategy, query: book.title, page });
      continue;
    }
    const query = queries[strategy];
    const key = normalizeTitle(query);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    plan.push({ strategy, query, page: 1 });
  }
  return plan;
}

async function search(
  book: BenchmarkBook,
  step: { query: string; page: number },
  remaining: number,
) {
  const request = searchRequest(step.query, step.page);
  const started = performance.now();
  const response = await requestPage(request, {
    attempts: Math.min(2, remaining),
    minimumDelayMs,
  });
  return {
    ...assessLookup(book, response, null, request),
    durationMs: Math.round(performance.now() - started),
  };
}

export async function runExperiment(
  book: BenchmarkBook,
  options: ExperimentOptions,
) {
  const budget = options.budget ?? maxRequests;
  if (!Number.isInteger(budget) || budget < 1 || budget > maxRequests)
    throw new Error("Request budget must be 1–5");
  const plan = searchPlan(book, options.strategies);
  if (!plan.length) throw new Error("No usable search strategy");
  const steps: {
    strategy: Strategy;
    source: "capture" | "live";
    requestCount: number;
    result: Diagnostic;
  }[] = [];
  let requestCount = 0;
  let stopReason = "Strategies completed";
  let morePages = false;
  for (const step of plan) {
    const { strategy } = step;
    if (strategy === "pages" && !morePages) break;
    const baseline = strategy === "original" ? options.baseline : undefined;
    if (
      baseline &&
      (baseline.book.title !== book.title ||
        baseline.book.author !== book.author ||
        baseline.request.variables.criteria.q !== book.title ||
        baseline.request.variables.criteria.pagination.page !== 1 ||
        baseline.result === "error")
    )
      throw new Error(
        "Expected a successful first-page response for this book",
      );
    if (!baseline && requestCount >= budget) {
      stopReason = "Request budget exhausted";
      break;
    }
    if (!baseline && requestCount) await wait(minimumDelayMs);
    const result =
      baseline ?? (await search(book, step, budget - requestCount));
    if (!baseline) requestCount += result.attempts.length;
    steps.push({
      strategy,
      source: baseline ? "capture" : "live",
      requestCount,
      result,
    });
    if (strategy === "original" || strategy === "pages")
      morePages = !!result.additionalResults;
    if (result.result === "error") {
      stopReason =
        result.attempts.at(-1)?.stopReason ?? "API or network failure";
      if (
        stopReason === "Rate limiting" &&
        requestCount === budget &&
        result.attempts.length === 1
      )
        stopReason = "Request budget exhausted after rate limiting";
      break;
    }
    if (result.match && !options.compare) {
      stopReason =
        strategy === "original" ? "Initial match" : "Successful fallback";
      break;
    }
  }
  if (
    stopReason === "Strategies completed" &&
    steps.at(-1)?.strategy === "pages" &&
    morePages
  )
    stopReason =
      requestCount === budget
        ? "Request budget exhausted at page limit with additional results"
        : "Page limit reached with additional results";
  return { book, steps, requestCount, budget, stopReason };
}

export type Experiment = Awaited<ReturnType<typeof runExperiment>>;
