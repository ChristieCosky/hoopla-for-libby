import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { normalizeTitle } from "../src/book.ts";
import { readBenchmark } from "./benchmark.ts";
import { replayRecord } from "./replay.ts";
import { runExperiment, strategies, type Strategy } from "./experiment.ts";
import { writeExperiment } from "./experiment-report.ts";
import type { Diagnostic } from "./lookup.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    title: { type: "string" },
    strategy: { type: "string", multiple: true },
    compare: { type: "boolean" },
    budget: { type: "string" },
  },
});
const title = normalizeTitle(values.title ?? "");
if (positionals.length !== 1 || !title)
  throw new Error(
    "Usage: npm run experiment -- <capture.jsonl|books.csv> --title <unique title> [--strategy name] [--compare] [--budget 1-5]",
  );
const selected = values.strategy ?? strategies;
if (selected.some((name) => !strategies.includes(name as Strategy)))
  throw new Error("Choose a strategy from " + strategies.join(", "));
const input = readFileSync(positionals[0], "utf8");
const captured = positionals[0].toLowerCase().endsWith(".jsonl");
const records = captured
  ? input
      .split(/\r?\n/)
      .filter((line) => line.trim())
      .map((line, index) => ({
        book: (JSON.parse(line) as Diagnostic).book,
        line,
        index,
      }))
  : readBenchmark(input).map((book) => ({ book, line: undefined, index: 0 }));
const matching = records.filter(({ book }) =>
  normalizeTitle(book.title).includes(title),
);
if (matching.length !== 1)
  throw new Error("Title must identify exactly one record");
const record = matching[0];
const baseline = record.line
  ? replayRecord(record.line, record.index)
  : undefined;
const experiment = await runExperiment(record.book, {
  strategies: selected as Strategy[],
  baseline,
  compare: values.compare,
  budget: values.budget === undefined ? undefined : Number(values.budget),
});
console.log(writeExperiment(experiment));
console.log(experiment.stopReason, experiment.requestCount, "live requests");
if (experiment.steps.at(-1)?.result.result === "error") process.exitCode = 1;
