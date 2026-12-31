import { appendFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Diagnostic } from "./lookup.ts";

export function csvRow(values: unknown[]) {
  return (
    values
      .map((value) => '"' + String(value ?? "").replaceAll('"', '""') + '"')
      .join(",") + "\r\n"
  );
}

function resultRow({
  book,
  result,
  selected,
  match,
  capturedResult,
  url,
  returned,
  failure,
  details,
  durationMs,
  initial,
  request,
  requestCount,
  fallbackReason,
  retrievalEvidence,
}: Diagnostic) {
  return csvRow([
    book.title,
    book.author,
    book.format,
    book.knownFormat,
    book.previous,
    result,
    capturedResult,
    match?.formats.join(", "),
    match?.matches.length ?? 0,
    selected?.format,
    selected?.titleId,
    url,
    returned,
    failure,
    details,
    durationMs,
    (initial?.request ?? request).variables.criteria.q,
    initial?.result ?? result,
    initial ? request.variables.criteria.q : null,
    initial ? result : null,
    fallbackReason,
    requestCount,
    retrievalEvidence,
  ]);
}

type SummaryRecord = Pick<
  Diagnostic,
  "book" | "result" | "selected" | "failure" | "capturedResult"
> & {
  outcomes: string[];
  fallback: boolean;
  retrievalEvidence?: string;
  cooldowns: number;
};

function successRate(records: SummaryRecord[]) {
  const successes = records.filter((row) => row.selected).length;
  return records.length
    ? `${successes}/${records.length} (${((100 * successes) / records.length).toFixed(1)}%)`
    : "N/A";
}

function summarize(records: SummaryRecord[]) {
  const completed = records.filter((row) => row.result !== "error");
  const positives = completed.filter(
    (row) => row.book.knownFormat && row.book.knownFormat !== "none",
  );
  const controls = completed.filter((row) => row.book.knownFormat === "none");
  const lines = [
    "# Hoopla search diagnostics",
    "",
    `- Total records processed — ${records.length}`,
    `- Successful lookups — ${completed.filter((row) => row.selected).length}`,
    `- False negatives — ${positives.filter((row) => !row.selected).length}`,
    `- API errors — ${records.length - completed.length}`,
    `- Previously successful, now missed — ${completed.filter((row) => row.book.previous === "y" && !row.selected).length}`,
    `- Previously missed, now successful — ${completed.filter((row) => row.book.previous === "n" && row.selected).length}`,
  ];
  const outcomes = records.flatMap((row) => row.outcomes);
  lines.push(
    "",
    "## Retrieval",
    "",
    `- Live requests — ${outcomes.length}`,
    `- Successful fallbacks — ${records.filter((row) => row.fallback && row.selected).length}`,
    `- Rate-limit events — ${records.reduce((total, row) => total + row.cooldowns, 0)}`,
  );
  for (const outcome of new Set(outcomes)) {
    lines.push(
      `- Requests resulting in ${outcome} — ${outcomes.filter((value) => value === outcome).length}`,
    );
  }
  for (const row of records.filter((row) => row.retrievalEvidence)) {
    lines.push(`- ${row.book.title} — ${row.retrievalEvidence}`);
  }
  if (records.some((row) => row.capturedResult)) {
    const gained = completed.filter(
      (row) => row.capturedResult === "not found" && row.selected,
    );
    const lost = completed.filter(
      (row) => row.capturedResult === "available" && !row.selected,
    );
    lines.push(
      "",
      "## Compared with capture",
      "",
      `- Newly successful — ${gained.length}`,
      `- Previously successful, now missed — ${lost.length}`,
      `- Remaining false negatives — ${positives.filter((row) => !row.selected).length}`,
    );
    for (const row of [...gained, ...lost]) {
      lines.push(
        `- ${row.selected ? "Recovered" : "Lost"} (record ${row.book.record}) — ${row.book.title.replace(/\s+/g, " ")}`,
      );
    }
  }
  if (records.some((row) => row.book.knownFormat === "none"))
    lines.push(
      `- False positives — ${controls.filter((row) => row.selected).length} of ${controls.length} completed controls`,
    );
  lines.push(
    "",
    "## Success rates for verified positives",
    "",
    "API errors excluded.",
    "",
  );
  for (const format of ["EBOOK", "AUDIOBOOK"]) {
    lines.push(
      `- Libby ${format} — ${successRate(positives.filter((row) => row.book.format === format))}`,
    );
    lines.push(
      `- Known Hoopla ${format} — ${successRate(positives.filter((row) => row.book.knownFormat === format))}`,
    );
  }
  lines.push(
    `- Same format — ${successRate(positives.filter((row) => row.book.format === row.book.knownFormat))}`,
    `- Cross-format — ${successRate(positives.filter((row) => row.book.format !== row.book.knownFormat))}`,
    "",
    "## Failure classifications",
    "",
  );
  for (const failure of new Set(records.map((row) => row.failure))) {
    if (failure)
      lines.push(
        `- ${failure} — ${records.filter((row) => row.failure === failure).length}`,
      );
  }
  return lines.join("\n") + "\n";
}

export function reportDirectory(root: string) {
  mkdirSync(root, { recursive: true });
  return mkdtempSync(
    join(root, new Date().toISOString().replaceAll(":", "-") + "-"),
  );
}

export function createReport(root: string) {
  const directory = reportDirectory(root);
  const csv = join(directory, "results.csv");
  const jsonl = join(directory, "diagnostics.jsonl");
  const records: SummaryRecord[] = [];
  writeFileSync(
    csv,
    csvRow([
      "Title",
      "Author",
      "Libby format",
      "Known Hoopla format",
      "Previous result",
      "Current result",
      "Captured result",
      "Available formats",
      "Qualifying match count",
      "Matched Hoopla format",
      "Matched Hoopla ID",
      "Matched Hoopla URL",
      "Candidate count",
      "Failure classification",
      "Failure details",
      "Duration (ms)",
      "Initial query",
      "Initial result",
      "Fallback query",
      "Fallback result",
      "Fallback reason",
      "Live requests",
      "Retrieval evidence",
    ]),
  );
  writeFileSync(jsonl, "");
  return {
    directory,
    append(record: Diagnostic) {
      appendFileSync(jsonl, JSON.stringify(record) + "\n");
      appendFileSync(csv, resultRow(record));
      const { book, result, selected, failure, capturedResult } = record;
      const pages = record.initial ? [record.initial, record] : [record];
      const outcomes = pages.flatMap((page) =>
        page.attempts.map((attempt) =>
          attempt.error
            ? attempt.error === "Hoopla HTTP 429"
              ? "rate limiting"
              : "error"
            : page.result,
        ),
      );
      records.push({
        book,
        result,
        selected,
        failure,
        capturedResult,
        outcomes,
        fallback: !!record.initial,
        retrievalEvidence: record.retrievalEvidence,
        cooldowns: outcomes.filter((value) => value === "rate limiting").length,
      });
      writeFileSync(join(directory, "summary.md"), summarize(records));
    },
  };
}
