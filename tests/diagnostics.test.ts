import { afterEach, expect, it, vi } from "vitest";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { parse } from "csv-parse/sync";
import { readBenchmark } from "../diagnostics/benchmark";
import { replayCapture, replayRecord } from "../diagnostics/replay";
import { diagnose } from "../diagnostics/lookup";
import { createReport } from "../diagnostics/report";
import { matchBook } from "../src/book";

const header = "Libby,title,author,isbn,Plugin Found?,Hoopla\n";
const [book, control] = readBenchmark(
  header + "(ebook),Story,Jane Doe,,n,(audio)\nE-book,Story,Jane Doe,,y,none",
);
const hit = {
  title: "Story",
  primaryArtist: { name: "Jane Doe" },
  kind: { name: "EBOOK" },
  titleId: "42",
};
const fetchMock = vi.fn<typeof fetch>();
vi.mock("node:timers/promises", () => ({ setTimeout: vi.fn() }));
afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

function respond(hits: unknown[], found = hits.length) {
  vi.stubGlobal(
    "fetch",
    fetchMock.mockResolvedValueOnce(
      Response.json({ data: { search: { hits, found } } }),
    ),
  );
}

it("reads quoted credits and titles, normalizes formats and validates ISBN checksums", () => {
  const rows = readBenchmark(
    header +
      '(Audio),"A, ""Story""","Jane Doe, John Doe",9.78E+12,Y,E-book\n' +
      "ebook,B,C,9780306406158,n,audiobook\nEBOOK,B,C,978-0-306-40615-7,,\naudio,B,C,0-8044-2957-X,n,none",
  );
  expect(rows[0]).toMatchObject({
    title: 'A, "Story"',
    author: "Jane Doe, John Doe",
    format: "AUDIOBOOK",
    knownFormat: "EBOOK",
    previous: "y",
  });
  expect(rows.map((row) => row.isbn)).toEqual([
    null,
    null,
    "9780306406157",
    "080442957X",
  ]);
  expect(rows[2].knownFormat).toBeNull();
});

it.each([
  [[], 0, "No search results returned"],
  [
    [{ ...hit, title: "Other", primaryArtist: { name: "Other" } }],
    1,
    "Search results returned but no matching title",
  ],
  [[{ ...hit, title: "Other" }], 1, "Title matching rejection"],
  [
    [{ ...hit, primaryArtist: { name: "Other" } }],
    1,
    "Author matching rejection",
  ],
  [
    [{ ...hit, title: "Other" }],
    50,
    "No qualifying match in retrieved candidates",
  ],
] as const)(
  "classifies %j with %i total hits as %s",
  async (hits, found, failure) => {
    respond([...hits], found);
    expect(await diagnose(book)).toMatchObject({
      failure,
      result: "not found",
      found,
      returned: hits.length,
    });
  },
);

it("shares exact-title precedence with production and records discarded hits", async () => {
  respond([
    { ...hit, titleId: "43", title: "Story: A Novel" },
    hit,
    { kind: { name: "MUSIC" } },
  ]);
  const result = await diagnose(book);
  expect(result.selected?.titleId).toBe(
    matchBook(
      book,
      result.candidates.map((candidate) => candidate.hit),
    )?.titleId,
  );
  expect(result.selected?.titleId).toBe("42");
  expect(result.match?.matches).toHaveLength(2);
  expect(result.match?.preference).toContain("exact title");
  expect(result.excluded[0].format).toBe("MUSIC");
  expect(result.request).toEqual(
    JSON.parse(String(fetchMock.mock.calls[0][1]?.body)),
  );
});

it("keeps transport failures separate and redacts exception text", async () => {
  vi.stubGlobal(
    "fetch",
    fetchMock.mockRejectedValue(new TypeError("private token")),
  );
  const result = await diagnose(book);
  expect(result).toMatchObject({
    result: "error",
    failure: "API or network error",
    returned: null,
    details: "Network error",
  });
  expect(JSON.stringify(result)).not.toContain("private token");
});

it("backs off on 429 and stops after two retries", async () => {
  vi.stubGlobal(
    "fetch",
    fetchMock.mockResolvedValue(
      new Response(null, { status: 429, headers: { "Retry-After": "1" } }),
    ),
  );
  const result = await diagnose(book);
  expect(result.attempts.map((attempt) => attempt.retryDelayMs)).toEqual([
    1000,
    2000,
    undefined,
  ]);
  expect(result.result).toBe("error");
  expect(fetchMock).toHaveBeenCalledTimes(3);
});

it("ends a lookup when Retry-After exceeds the backoff bound", async () => {
  vi.stubGlobal(
    "fetch",
    fetchMock.mockResolvedValue(
      new Response(null, { status: 429, headers: { "Retry-After": "60" } }),
    ),
  );
  expect(await diagnose(book)).toMatchObject({
    result: "error",
    details: "Hoopla HTTP 429",
  });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it("recovers after throttling and respects longer retry windows", async () => {
  fetchMock.mockResolvedValueOnce(
    new Response(null, { status: 429, headers: { "Retry-After": "5" } }),
  );
  respond([hit]);
  const result = await diagnose(book);
  expect(result.attempts[0].retryDelayMs).toBe(5000);
  expect(result.result).toBe("available");
});

it("persists each lookup and separates controls, verified misses and errors", async () => {
  const root = mkdtempSync(join(tmpdir(), "hoopla-"));
  try {
    const report = createReport(root);
    const read = (name: string) =>
      readFileSync(join(report.directory, name), "utf8");
    respond([]);
    report.append(await diagnose(book));
    expect(JSON.parse(read("diagnostics.jsonl"))).toMatchObject({
      result: "not found",
    });
    respond([hit]);
    report.append(await diagnose(control));
    fetchMock.mockRejectedValueOnce(new TypeError("Offline"));
    report.append(await diagnose(book));
    const rows = parse<Record<string, string>>(read("results.csv"), {
      columns: true,
    });
    expect(rows).toHaveLength(3);
    expect(rows[1]["Matched Hoopla URL"]).toBe(
      "https://www.hoopladigital.com/title/42",
    );
    expect(rows[2]["Candidate count"]).toBe("");
    const summary = read("summary.md");
    expect(summary).toContain("False negatives — 1");
    expect(summary).toContain("False positives — 1");
    expect(summary).toContain("API errors — 1");
    expect(summary).toContain("Cross-format — 0/1");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it("reports the production fallback and replays both responses without network", async () => {
  const query = { ...book, title: "Story: A Novel" };
  respond([]);
  respond([hit]);
  const record = await diagnose(query, { production: true });
  expect(record).toMatchObject({
    requestCount: 2,
    fallbackReason: "subtitle",
    initial: { result: "not found" },
    result: "available",
    selected: { titleId: "42" },
  });
  expect(record.request.variables.criteria.q).toBe("story Jane Doe");
  expect(fetchMock).toHaveBeenCalledTimes(2);
  const replay = replayRecord(JSON.stringify(record), 0);
  expect(replay).toMatchObject({
    requestCount: 0,
    result: "available",
    initial: { result: "not found" },
  });
  expect(fetchMock).toHaveBeenCalledTimes(2);
  const incomplete = replayRecord(JSON.stringify(record.initial), 0);
  expect(incomplete.retrievalEvidence).toContain("cannot be evaluated offline");
  const root = mkdtempSync(join(tmpdir(), "production-"));
  try {
    const report = createReport(root);
    report.append(record);
    const summary = readFileSync(join(report.directory, "summary.md"), "utf8");
    expect(summary).toContain("Live requests — 2");
    expect(summary).toContain("Successful fallbacks — 1");
    expect(summary).toContain("Requests resulting in not found — 1");
    expect(
      parse(readFileSync(join(report.directory, "results.csv")), {
        columns: true,
      }),
    ).toMatchObject([
      {
        "Initial result": "not found",
        "Fallback result": "available",
        "Live requests": "2",
      },
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it("stops the production benchmark on a fallback 429 without retrying", async () => {
  respond([]);
  fetchMock.mockResolvedValueOnce(
    new Response(null, { status: 429, headers: { "Retry-After": "120" } }),
  );
  const record = await diagnose(
    { ...book, title: "Story: A Novel" },
    { production: true },
  );
  expect(record).toMatchObject({
    result: "error",
    failure: "Rate limiting",
    requestCount: 2,
    attempts: [{ retryAfterMs: 120000 }],
  });
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it("replays captured candidates without network or changes to the source", async () => {
  const root = mkdtempSync(join(tmpdir(), "hoopla-"));
  try {
    vi.stubGlobal("fetch", fetchMock);
    const source = join(root, "input.jsonl");
    const capture = JSON.stringify({
      book: {
        ...book,
        title: "Story, Updated Edition, With a New Preface",
        author: "John Smith, Jane Doe",
      },
      result: "not found",
      found: 2,
      returned: 2,
      excluded: [],
      candidates: [
        {
          hit: {
            titleId: "42",
            author: "Jane Doe",
            title: "Story (A Novel)",
            format: "AUDIOBOOK",
          },
        },
        {
          hit: {
            titleId: "43",
            author: "Jane Doe",
            title: "Story",
            format: "EBOOK",
          },
        },
      ],
    });
    writeFileSync(source, capture);
    const directory = replayCapture(source, root);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(readFileSync(source, "utf8")).toBe(capture);
    const read = (name: string) => readFileSync(join(directory, name), "utf8");
    expect(read("summary.md")).toContain("Newly successful — 1");
    expect(read("summary.md")).toContain("Remaining false negatives — 0");
    expect(JSON.parse(read("diagnostics.jsonl"))).toMatchObject({
      authors: [{ normalized: "john smith" }, { normalized: "jane doe" }],
      normalizedTitle: "story updated edition with a new preface",
      mainTitle: "story",
      editionQualifiers: ["updated edition", "with a new preface"],
      candidates: [
        {
          matchingAuthors: [{ name: "Jane Doe" }],
          mainTitle: "story",
          parentheticalExtension: "a novel",
          titleMatch: "subtitle",
        },
        { titleMatch: "edition" },
      ],
      match: { preference: expect.stringContaining("edition") },
      failure: null,
      selected: { titleId: "43" },
    });
    expect(parse(read("results.csv"), { columns: true })).toMatchObject([
      {
        "Available formats": "EBOOK, AUDIOBOOK",
        "Qualifying match count": "2",
        "Captured result": "not found",
      },
    ]);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
