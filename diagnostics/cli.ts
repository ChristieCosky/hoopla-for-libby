import { readFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { setTimeout as wait } from "node:timers/promises";
import { normalizeTitle } from "../src/book.ts";
import { readBenchmark } from "./benchmark.ts";
import { diagnose } from "./lookup.ts";
import { createReport } from "./report.ts";

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    title: { type: "string" },
    missed: { type: "boolean" },
    "delay-ms": { type: "string", default: "1000" },
  },
});
if (positionals.length !== 1)
  throw new Error(
    "Usage: npm run diagnose -- <csv> [--title text] [--missed] [--delay-ms 1000]",
  );
const delayMs = Number(values["delay-ms"]);
if (!/^\d+$/.test(values["delay-ms"]) || delayMs > 2147483647)
  throw new Error("Invalid delay in milliseconds");
const title = normalizeTitle(values.title ?? "");
if (values.title !== undefined && !title) throw new Error("Empty title filter");
const books = readBenchmark(readFileSync(positionals[0], "utf8")).filter(
  (book) =>
    (!values.missed || book.previous === "n") &&
    normalizeTitle(book.title).includes(title),
);
if (!books.length) throw new Error("No matching records");
const report = createReport("diagnostics/reports");
console.log(report.directory);
for (const [index, book] of books.entries()) {
  if (index) await wait(delayMs);
  report.append(await diagnose(book));
  console.log(`${index + 1}/${books.length}`);
}
