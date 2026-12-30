import { parse } from "csv-parse/sync";
import type { Book } from "../src/book.ts";

const columns = ["Libby", "title", "author", "isbn", "Plugin Found?", "Hoopla"];

function parseFormat(value: string): Book["format"] {
  const label = value.toLowerCase().replace(/[()\s-]/g, "");
  if (label === "ebook") return "EBOOK";
  if (label === "audio" || label === "audiobook") return "AUDIOBOOK";
  throw new Error("Unsupported media format");
}

function isbnOf(value: string) {
  const isbn = value.replace(/[\s-]/g, "").toUpperCase();
  if (/^\d{9}[\dX]$/.test(isbn)) {
    const sum = [...isbn].reduce(
      (total, digit, index) =>
        total + (digit === "X" ? 10 : Number(digit)) * (10 - index),
      0,
    );
    if (sum % 11 === 0) return isbn;
  }
  if (/^97[89]\d{10}$/.test(isbn)) {
    const sum = [...isbn].reduce(
      (total, digit, index) => total + Number(digit) * (index % 2 ? 3 : 1),
      0,
    );
    if (sum % 10 === 0) return isbn;
  }
  return null;
}

export function readBenchmark(csv: string) {
  const rows: string[][] = parse(csv, {
    bom: true,
    skip_empty_lines: true,
    trim: true,
  });
  const header = rows.shift();
  if (
    header?.length !== columns.length ||
    !columns.every((name, index) => header[index] === name)
  )
    throw new Error("Expected CSV header " + columns.join(","));
  return rows.map(([libby, title, author, isbn, previous, hoopla], index) => {
    if (!title.trim() || !author.trim() || !/^[yn]?$/i.test(previous))
      throw new Error(
        "Invalid title, author or previous result in record " + (index + 1),
      );
    const knownFormat =
      hoopla.toLowerCase() === "none"
        ? ("none" as const)
        : hoopla
          ? parseFormat(hoopla)
          : null;
    return {
      record: index + 1,
      title,
      author,
      format: parseFormat(libby),
      isbn: isbnOf(isbn),
      previous: previous.toLowerCase(),
      knownFormat,
    };
  });
}
export type BenchmarkBook = ReturnType<typeof readBenchmark>[number];
