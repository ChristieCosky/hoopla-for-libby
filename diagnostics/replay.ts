import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { assessLookup, type Diagnostic } from "./lookup.ts";
import { createReport } from "./report.ts";
import { fallbackDecision } from "../src/retrieval.ts";

function replayPage(capture: Diagnostic, index: number) {
  const { book, candidates, result, found, returned, excluded } = capture;
  if (
    !book?.title ||
    !book.author ||
    !Array.isArray(candidates) ||
    !Array.isArray(excluded) ||
    !["available", "not found", "error"].includes(result)
  ) {
    throw new Error(`Invalid diagnostic record ${index + 1}`);
  }
  const titles = candidates.map(({ hit }) => hit);
  if (
    result !== "error" &&
    (found === null ||
      returned === null ||
      !Number.isSafeInteger(found) ||
      !Number.isSafeInteger(returned) ||
      found < returned ||
      returned !== titles.length + excluded.length)
  ) {
    throw new Error(`Invalid hit counts in record ${index + 1}`);
  }
  const search =
    found !== null && returned !== null && result !== "error"
      ? {
          page: { titles, found, returned, excluded },
          attempts: [],
          error: null,
        }
      : { page: null, attempts: [], error: "Captured API or network error" };
  return assessLookup(book, search, result, capture.request);
}

export function replayRecord(line: string, index: number): Diagnostic {
  const capture: Diagnostic = JSON.parse(line);
  const started = performance.now();
  const first = replayPage(capture.initial ?? capture, index);
  let result = first;
  let fallbackReason = first.match ? "initial match" : "initial request failed";
  let retrievalEvidence: string | undefined;
  if (
    first.result === "not found" &&
    first.found !== null &&
    first.returned !== null
  ) {
    const decision = fallbackDecision(first.book, {
      titles: first.candidates.map((candidate) => candidate.hit),
      found: first.found,
      returned: first.returned,
    });
    fallbackReason = decision.reason;
    if (decision.query) {
      if (
        capture.initial &&
        capture.request.variables.criteria.q === decision.query
      ) {
        result = replayPage(capture, index);
      } else {
        retrievalEvidence =
          "Fallback response unavailable. Retrieval improvement cannot be evaluated offline.";
      }
    }
  }
  return {
    ...result,
    initial: result === first ? undefined : { ...first, durationMs: 0 },
    capturedResult: capture.result,
    fallbackReason,
    retrievalEvidence,
    requestCount: 0,
    durationMs: Math.round(performance.now() - started),
  };
}

export function replayCapture(path: string, root = "diagnostics/reports") {
  const lines = readFileSync(path, "utf8")
    .split(/\r?\n/)
    .filter((line) => line.trim());
  if (!lines.length) throw new Error("Empty diagnostic capture");
  const report = createReport(root);
  for (const [index, line] of lines.entries())
    report.append(replayRecord(line, index));
  return report.directory;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 3)
    throw new Error("Usage: npm run replay -- <diagnostics.jsonl>");
  console.log(replayCapture(process.argv[2]));
}
