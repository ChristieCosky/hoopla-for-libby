import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { csvRow, reportDirectory } from "./report.ts";
import type { Experiment } from "./experiment.ts";

export function writeExperiment(
  experiment: Experiment,
  root = "diagnostics/reports",
) {
  const directory = reportDirectory(root);
  const { book, steps, requestCount, budget, stopReason } = experiment;
  const lines = [
    "# Search experiment",
    "",
    book.title,
    "",
    `Live requests — ${requestCount}/${budget}`,
    `Stop — ${stopReason}`,
    "",
  ];
  const csv = [
    csvRow([
      "Strategy",
      "Source",
      "Request",
      "Budget",
      "Query",
      "Page",
      "Total hits",
      "Returned hits",
      "More results",
      "Qualifying matches",
      "Preferred ID",
      "Preferred URL",
      "Formats",
      "Known format found",
      "Duration (ms)",
      "Outcome",
      "Retry delay (ms)",
      "Stop reason",
    ]),
  ];
  const jsonl: string[] = [];
  for (const [
    stepIndex,
    { strategy, source, result, requestCount: count },
  ] of steps.entries()) {
    const lastStep = stepIndex === steps.length - 1;
    const { q, pagination } = result.request.variables.criteria;
    const outcome = result.match
      ? strategy === "original"
        ? "Initial match"
        : "Successful fallback"
      : result.failure;
    const attempts = source === "live" ? result.attempts : [{ durationMs: 0 }];
    for (const [index, attempt] of attempts.entries()) {
      const sequence =
        source === "live" ? count - attempts.length + index + 1 : 0;
      const final = index === attempts.length - 1;
      const status = final ? outcome : "Rate limiting";
      const stop = final && lastStep ? stopReason : "";
      csv.push(
        csvRow([
          strategy,
          source,
          sequence,
          budget,
          q,
          pagination.page,
          final ? result.found : null,
          final ? result.returned : null,
          final ? result.additionalResults : null,
          final ? (result.match?.matches.length ?? 0) : null,
          final ? result.selected?.titleId : null,
          final ? result.url : null,
          final ? result.match?.formats.join(", ") : null,
          final ? result.knownFormatFound : null,
          attempt.durationMs,
          status,
          attempt.retryDelayMs,
          stop,
        ]),
      );
      const details = [status];
      if (final && result.found !== null)
        details.push(`${result.returned}/${result.found} hits`);
      if (final && result.match)
        details.push(
          `${result.match.formats.join(", ")} [${result.selected?.titleId}](${result.url})`,
        );
      if (attempt.retryDelayMs)
        details.push(`waiting ${attempt.retryDelayMs} ms`);
      lines.push(
        `- ${strategy} (${source}, page ${pagination.page}, request ${sequence}) — ${q} — ${details.join(", ")}`,
      );
    }
    jsonl.push(
      JSON.stringify({
        ...result,
        strategy,
        source,
        requestCount: count,
        budget,
        stopReason: lastStep ? stopReason : null,
      }),
    );
  }
  writeFileSync(join(directory, "summary.md"), lines.join("\n") + "\n");
  writeFileSync(join(directory, "results.csv"), csv.join(""));
  writeFileSync(join(directory, "diagnostics.jsonl"), jsonl.join("\n") + "\n");
  return directory;
}
