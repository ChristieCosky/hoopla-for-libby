import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { setTimeout as wait } from "node:timers/promises";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parse } from "csv-parse/sync";
import { runExperiment, strategies } from "../diagnostics/experiment";
import { writeExperiment } from "../diagnostics/experiment-report";
import { readBenchmark } from "../diagnostics/benchmark";
import { replayRecord } from "../diagnostics/replay";
import { queryVariants, retrieveBook } from "../src/retrieval";
import { searchHoopla } from "../src/hoopla";

vi.mock("node:timers/promises", () => ({ setTimeout: vi.fn() }));
const [book] = readBenchmark(
  'Libby,title,author,isbn,Plugin Found?,Hoopla\n(ebook),Story: A Novel,"Jane Doe, Alan Smith",,n,(audio)',
);
const hit = {
  title: "Story",
  author: "Jane Doe",
  format: "AUDIOBOOK" as const,
  titleId: "123",
};
const raw = {
  title: hit.title,
  primaryArtist: { name: hit.author },
  kind: { name: hit.format },
  titleId: hit.titleId,
};
const page = (hits: unknown[], found = hits.length) =>
  Response.json({ data: { search: { hits, found } } });
const throttle = (seconds: string) =>
  new Response(null, { status: 429, headers: { "Retry-After": seconds } });
const fetchMock = vi.fn<typeof fetch>();
beforeEach(() => vi.stubGlobal("fetch", fetchMock));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});
const fallback = () => "Story Jane Doe";

it("builds queries from the parsed main title and primary author", () => {
  expect(queryVariants(book)).toEqual({
    original: book.title,
    "main-author": "story Jane Doe",
    main: "story",
    "full-author": "Story: A Novel Jane Doe",
  });
  expect(
    queryVariants({
      ...book,
      title: "Story (A Novel)",
      author: "Doe, Jane; Smith, Alan",
    })["main-author"],
  ).toBe("story Jane Doe");
});

it("uses the initial hit even when the other format is absent", async () => {
  const search = vi.fn(async () => [hit]);
  expect(await retrieveBook(book, search, fallback)).toMatchObject({
    formats: ["AUDIOBOOK"],
  });
  expect(search).toHaveBeenCalledExactlyOnceWith(book.title);
});

it("bounds production to one distinct fallback and matches against the original book", async () => {
  const search = vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([hit]);
  expect(await retrieveBook(book, search, fallback)).toMatchObject({
    titleId: "123",
  });
  expect(search.mock.calls).toEqual([[book.title], ["Story Jane Doe"]]);
  search.mockReset().mockResolvedValue([]);
  expect(await retrieveBook(book, search, fallback)).toBeNull();
  expect(search).toHaveBeenCalledTimes(2);
  for (const alternative of ["", "STORY — A NOVEL"]) {
    search.mockClear();
    expect(await retrieveBook(book, search, () => alternative)).toBeNull();
    expect(search).toHaveBeenCalledOnce();
  }
});

it("does not convert cancellation into a definitive negative", async () => {
  const search = vi
    .fn()
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce(undefined);
  expect(await retrieveBook(book, search, fallback)).toBeUndefined();
});

it.each([
  () => throttle("1"),
  () => Response.json({}),
  () => new Response(null, { status: 503 }),
])("skips production fallback after a failed response", async (response) => {
  fetchMock.mockResolvedValueOnce(response());
  await expect(retrieveBook(book, searchHoopla, fallback)).rejects.toThrow();
  expect(fetchMock).toHaveBeenCalledOnce();
});

it("stops after a successful alternative unless comparing", async () => {
  fetchMock.mockResolvedValueOnce(page([])).mockResolvedValueOnce(page([raw]));
  const result = await runExperiment(book, { strategies: [...strategies] });
  expect(result.stopReason).toBe("Successful fallback");
  expect(result.requestCount).toBe(2);
  expect(result.steps[1].result.knownFormatFound).toBe(true);
  expect(wait).toHaveBeenCalledExactlyOnceWith(2000);
});

it("deduplicates equivalent queries and never overlaps requests", async () => {
  const first = Promise.withResolvers<Response>();
  fetchMock
    .mockReturnValueOnce(first.promise)
    .mockResolvedValueOnce(page([raw]));
  const run = runExperiment(
    { ...book, title: "Story" },
    { strategies: [...strategies], compare: true },
  );
  expect(fetchMock).toHaveBeenCalledOnce();
  first.resolve(page([]));
  const result = await run;
  expect(result.steps.map((s) => s.strategy)).toEqual([
    "original",
    "main-author",
  ]);
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it("enforces a five-request cap including retries and limits pagination", async () => {
  fetchMock
    .mockResolvedValueOnce(throttle("4"))
    .mockImplementation(async () => page([{ ...raw, title: "Other" }], 261));
  const result = await runExperiment(book, {
    strategies: [...strategies],
    compare: true,
  });
  expect(result.stopReason).toBe("Request budget exhausted");
  expect(result.requestCount).toBe(5);
  expect(fetchMock).toHaveBeenCalledTimes(5);
  expect(vi.mocked(wait).mock.calls).toEqual([[4000], [2000], [2000], [2000]]);
  expect(result.steps[0].result.attempts).toHaveLength(2);
  await expect(
    runExperiment(book, { strategies: ["main"], budget: 6 }),
  ).rejects.toThrow();
});

it("stops on repeated throttling and excessive cooldowns", async () => {
  fetchMock.mockImplementation(async () => throttle("1"));
  const limited = await runExperiment(book, {
    strategies: ["main", "full-author"],
    compare: true,
  });
  expect(limited.stopReason).toBe("Rate limiting");
  expect(limited.requestCount).toBe(2);
  expect(wait).toHaveBeenCalledExactlyOnceWith(2000);
  fetchMock.mockResolvedValueOnce(throttle("60"));
  const cooldown = await runExperiment(book, { strategies: ["main"] });
  expect(cooldown.stopReason).toContain("Cooldown");
  expect(cooldown.requestCount).toBe(1);
  expect(wait).toHaveBeenCalledOnce();
});

it("does not retry when a 429 consumes the last request", async () => {
  fetchMock.mockResolvedValueOnce(throttle("2"));
  const result = await runExperiment(book, { strategies: ["main"], budget: 1 });
  expect(result.stopReason).toContain("budget exhausted");
  expect(wait).not.toHaveBeenCalled();
  expect(fetchMock).toHaveBeenCalledOnce();
});

it("honors date-based Retry-After and stops on a subsequent network error", async () => {
  const date = new Date("2026-01-01T12:00:00Z");
  vi.setSystemTime(date);
  try {
    fetchMock
      .mockResolvedValueOnce(
        throttle(new Date(date.getTime() + 7000).toUTCString()),
      )
      .mockRejectedValueOnce(new TypeError("Offline"));
    const run = await runExperiment(book, {
      strategies: ["main", "full-author"],
      compare: true,
    });
    expect(run.stopReason).toBe("API or network failure");
    expect(run.requestCount).toBe(2);
    expect(wait).toHaveBeenCalledExactlyOnceWith(7000);
    expect(run.steps[0].result.attempts[0].retryAfterMs).toBe(7000);
  } finally {
    vi.useRealTimers();
  }
});

it("does not request extra pages when the original response is complete", async () => {
  fetchMock.mockResolvedValueOnce(page([]));
  const experiment = await runExperiment(book, {
    strategies: ["pages"],
    compare: true,
  });
  expect(experiment.requestCount).toBe(1);
  expect(experiment.steps[0].result.additionalResults).toBe(false);
});

it("does not issue a second production request after a transport error or timeout", async () => {
  for (const error of [
    new TypeError("Offline"),
    new DOMException("Timeout", "TimeoutError"),
  ]) {
    fetchMock.mockClear().mockRejectedValueOnce(error);
    await expect(retrieveBook(book, searchHoopla, fallback)).rejects.toBe(
      error,
    );
    expect(fetchMock).toHaveBeenCalledOnce();
  }
});

it("reports a captured first page and two additional pages without repeating the original", async () => {
  const baseline = replayRecord(
    JSON.stringify({
      book,
      result: "not found",
      returned: 1,
      found: 261,
      excluded: [],
      candidates: [{ hit: { ...hit, title: "Other" } }],
    }),
    0,
  );
  fetchMock.mockImplementation(async () =>
    page([{ ...raw, title: "Other" }], 261),
  );
  const experiment = await runExperiment(book, {
    strategies: ["pages"],
    baseline,
  });
  expect(experiment.requestCount).toBe(2);
  expect(experiment.stopReason).toContain("Page limit");
  expect(
    fetchMock.mock.calls.map(
      ([, options]) =>
        JSON.parse(String(options?.body)).variables.criteria.pagination.page,
    ),
  ).toEqual([2, 3]);
  const root = mkdtempSync(join(tmpdir(), "experiment-"));
  try {
    const directory = writeExperiment(experiment, root);
    const read = (file: string) => readFileSync(join(directory, file), "utf8");
    expect(parse(read("results.csv"), { columns: true })).toMatchObject([
      { Source: "capture", Request: "0" },
      { Page: "2", Request: "1" },
      { Page: "3", Request: "2", "More results": "true" },
    ]);
    expect(read("summary.md")).toContain("2/5");
    expect(JSON.parse(read("diagnostics.jsonl").split("\n")[2])).toMatchObject({
      budget: 5,
      requestCount: 2,
      additionalResults: true,
      knownFormatFound: false,
      stopReason: experiment.stopReason,
    });
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
