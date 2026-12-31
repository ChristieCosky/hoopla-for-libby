import { afterEach, it, expect, vi } from "vitest";
import type { Book } from "../src/book";

afterEach(() => {
  vi.doUnmock("../src/retrieval");
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("keeps the production fallback disabled on a miss with a usable alternative", async () => {
  const request = vi.fn(emptySearch);
  const lookup = await startBackground(request);
  const book = { ...sample, title: "One: A Novel" };
  expect(await lookup(book)).toBeNull();
  expect(await lookup(book)).toBeNull();
  expect(request).toHaveBeenCalledOnce();
});

it("shares a fallback between concurrent lookups and drops disconnected consumers", async () => {
  // Exercise the future policy through the actual scheduler without enabling it.
  vi.doMock("../src/retrieval", async () => {
    const actual =
      await vi.importActual<typeof import("../src/retrieval")>(
        "../src/retrieval",
      );
    return {
      ...actual,
      retrieveBook: (
        book: Book,
        search: Parameters<typeof actual.retrieveBook>[1],
      ) => actual.retrieveBook(book, search, () => "Alternative"),
    };
  });
  const initial = Promise.withResolvers<Response>();
  const request = vi
    .fn()
    .mockReturnValueOnce(initial.promise)
    .mockImplementation(emptySearch);
  const onConnect = vi.fn();
  const lookup = await startBackground(request, onConnect);
  const port = {
    name: "hoopla-list",
    onDisconnect: { addListener: vi.fn() },
    onMessage: { addListener: vi.fn() },
    postMessage: vi.fn(),
  };
  onConnect.mock.calls[0][0](port);
  const list = port.onMessage.addListener.mock.calls[0][0];
  const abandoned = list({ book: sample });
  await vi.waitFor(() => expect(request).toHaveBeenCalledOnce());
  for (const [disconnect] of port.onDisconnect.addListener.mock.calls)
    disconnect();
  initial.resolve(await emptySearch());
  await abandoned;
  expect(request).toHaveBeenCalledOnce();
  expect(await lookup({ cacheOnly: sample })).toEqual({ match: undefined });
  const results = await Promise.all([
    lookup(sample),
    lookup({ ...sample, format: "AUDIOBOOK" }),
  ]);
  expect(results).toEqual([null, null]);
  expect(request).toHaveBeenCalledTimes(3);
  expect(await lookup({ cacheOnly: sample })).toEqual({ match: null });
});

async function startBackground(request: typeof fetch, onConnect = vi.fn()) {
  const cache: Record<string, unknown> = {};
  let lookup!: (
    book: Book | { cacheOnly: Book } | { retry: Book },
  ) => Promise<unknown>;
  vi.stubGlobal("browser", {
    runtime: {
      onConnect: { addListener: onConnect },
      onMessage: {
        addListener: (listener: typeof lookup) => {
          lookup = listener;
        },
      },
    },
    storage: {
      local: {
        get: async () => ({ ...cache }),
        remove: async (keys: string[]) => {
          for (const key of keys) delete cache[key];
        },
        set: async (items: object) => Object.assign(cache, items),
      },
    },
  });
  vi.stubGlobal("fetch", request);
  vi.resetModules();
  await import("../src/background");
  return lookup;
}

it("limits shared searches to three and drops abandoned queued titles", async () => {
  const gates = Array.from({ length: 4 }, () =>
    Promise.withResolvers<Response>(),
  );
  const request = vi
    .fn()
    .mockImplementation(() => gates[request.mock.calls.length - 1].promise);
  const onConnect = vi.fn();
  const lookup = await startBackground(request, onConnect);
  const book: Book = { title: "One", author: "An Author", format: "EBOOK" };
  const empty = () =>
    Response.json({ data: { search: { found: 0, hits: [] } } });
  const results = ["One", "Two", "Three"].map((title) =>
    lookup({ ...book, title }),
  );
  results.push(lookup(book));
  const port = {
    name: "hoopla-list",
    onDisconnect: { addListener: vi.fn() },
    onMessage: { addListener: vi.fn() },
    postMessage: vi.fn(),
  };
  onConnect.mock.calls[0][0](port);
  const abandoned = port.onMessage.addListener.mock.calls[0][0]({
    book: { ...book, title: "Obsolete" },
  });
  results.push(lookup({ ...book, title: "Four" }));
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(3));
  for (const [disconnect] of port.onDisconnect.addListener.mock.calls)
    disconnect();
  await abandoned;
  expect(port.postMessage).not.toHaveBeenCalled();
  gates[0].resolve(empty());
  await vi.waitFor(() => expect(request).toHaveBeenCalledTimes(4));
  expect(JSON.parse(request.mock.calls[3][1].body).variables.criteria.q).toBe(
    "Four",
  );
  for (const gate of gates.slice(1)) gate.resolve(empty());
  expect(await Promise.all(results)).toEqual([null, null, null, null, null]);
  expect(await lookup(book)).toBeNull();
  expect(request).toHaveBeenCalledTimes(4);
});

it("shares concurrent searches, retries errors and reuses persistent results after restart", async () => {
  const book: Book = {
    title: "The Calamity Club",
    author: "Kathryn Stockett",
    format: "AUDIOBOOK",
  };
  const audioMatch = { titleId: "19769978", formats: ["AUDIOBOOK"] };
  const hit = {
    title: book.title,
    titleId: "19769978",
    primaryArtist: { name: book.author },
    kind: { name: book.format },
  };
  const request = vi
    .fn()
    .mockRejectedValueOnce(new Error("Offline"))
    .mockResolvedValueOnce(
      Response.json({ data: { search: { found: 1, hits: [hit] } } }),
    );
  const lookup = await startBackground(request);
  await expect(lookup(book)).rejects.toThrow("Offline");
  expect(
    await Promise.all([lookup(book), lookup({ ...book, format: "EBOOK" })]),
  ).toEqual([audioMatch, audioMatch]);
  vi.resetModules();
  await import("../src/background");
  expect(await lookup({ ...book, title: book.title.toUpperCase() })).toEqual(
    audioMatch,
  );
  expect(await lookup({ ...book, format: "EBOOK" })).toEqual(audioMatch);
  expect(request).toHaveBeenCalledTimes(2);
});

const ebook = { titleId: "123", formats: ["EBOOK" as const] };
const sample: Book = { title: "One", author: "An Author", format: "EBOOK" };
const emptySearch = async () =>
  Response.json({ data: { search: { found: 0, hits: [] } } });

it.each([
  [new Date(2026, 4, 1), new Date(2026, 4, 8)],
  [new Date(2026, 4, 31, 23, 59), new Date(2026, 5, 1)],
])("expires a match and a miss between %s and %s", async (created, expires) => {
  vi.setSystemTime(created);
  const request = vi.fn(async () =>
    Response.json({
      data: {
        search: {
          found: 1,
          hits: [
            {
              title: sample.title,
              primaryArtist: { name: sample.author },
              titleId: "123",
              kind: { name: sample.format },
            },
          ],
        },
      },
    }),
  );
  const lookup = await startBackground(request);
  const miss = { ...sample, author: "Other Author" };
  expect(await Promise.all([lookup(sample), lookup(miss)])).toEqual([
    ebook,
    null,
  ]);
  vi.setSystemTime(expires.getTime() - 1);
  expect(await Promise.all([lookup(sample), lookup(miss)])).toEqual([
    ebook,
    null,
  ]);
  expect(request).toHaveBeenCalledOnce();
  vi.setSystemTime(expires);
  expect(await Promise.all([lookup(sample), lookup(miss)])).toEqual([
    ebook,
    null,
  ]);
  expect(request).toHaveBeenCalledTimes(2);
});

it("evicts the oldest result when adding entry 2001", async () => {
  const request = vi.fn(emptySearch);
  const lookup = await startBackground(request);
  for (let index = 0; index <= 2000; index++) {
    await lookup({ ...sample, title: String(index) });
  }
  const stored = await browser.storage.local.get(null);
  expect(Object.keys(stored)).toHaveLength(2000);
  await lookup({ ...sample, title: "1" });
  expect(request).toHaveBeenCalledTimes(2001);
  await lookup({ ...sample, title: "0" });
  expect(request).toHaveBeenCalledTimes(2002);
});

it("retries malformed responses and shares a normalized list lookup with details", async () => {
  const request = vi.fn(emptySearch).mockResolvedValueOnce(Response.json({}));
  const onConnect = vi.fn();
  const lookup = await startBackground(request, onConnect);
  await expect(lookup(sample)).rejects.toThrow("Invalid Hoopla");
  const port = {
    name: "hoopla-list",
    onDisconnect: { addListener: vi.fn() },
    onMessage: { addListener: vi.fn() },
    postMessage: vi.fn(),
  };
  onConnect.mock.calls[0][0](port);
  const list = port.onMessage.addListener.mock.calls[0][0];
  await Promise.all([
    list({ book: sample }),
    lookup({ ...sample, title: "ONE", author: "Dr. An Author" }),
  ]);
  expect(port.postMessage).toHaveBeenCalledWith({ match: null });
  await lookup(sample);
  await list({ book: sample });
  expect(request).toHaveBeenCalledTimes(2);
});

it("rechecks a cached detail miss only on explicit retry", async () => {
  const request = vi.fn(emptySearch);
  const lookup = await startBackground(request);
  expect(await lookup(sample)).toBeNull();
  expect(await lookup(sample)).toBeNull();
  expect(request).toHaveBeenCalledTimes(1);
  expect(await lookup({ retry: sample })).toBeNull();
  expect(request).toHaveBeenCalledTimes(2);
});

it("reads only cached entries and refreshes a cached miss on explicit retry", async () => {
  const onConnect = vi.fn();
  const request = vi.fn(emptySearch);
  const lookup = await startBackground(request, onConnect);
  const read = () => lookup({ cacheOnly: sample });
  expect(await read()).toEqual({ match: undefined });
  expect(request).not.toHaveBeenCalled();
  await lookup(sample);
  expect(await read()).toEqual({ match: null });
  const port = {
    name: "hoopla-list",
    onDisconnect: { addListener: vi.fn() },
    onMessage: { addListener: vi.fn() },
    postMessage: vi.fn(),
  };
  onConnect.mock.calls[0][0](port);
  const list = port.onMessage.addListener.mock.calls[0][0];
  const before = Date.now();
  vi.setSystemTime(before + 1000);
  request.mockResolvedValueOnce(
    Response.json({
      data: {
        search: {
          found: 1,
          hits: [
            {
              title: sample.title,
              primaryArtist: { name: sample.author },
              titleId: "123",
              kind: { name: sample.format },
            },
          ],
        },
      },
    }),
  );
  await list({ book: sample, retry: true });
  expect(port.postMessage).toHaveBeenCalledWith({ match: ebook });
  expect(await read()).toEqual({ match: ebook });
  expect(await lookup(sample)).toEqual(ebook);
  expect(request).toHaveBeenCalledTimes(2);
  expect(Object.values(await browser.storage.local.get(null))).toEqual([
    expect.objectContaining({ timestamp: before + 1000, match: ebook }),
  ]);
});

it("waits for storage initialization before saving a match", async () => {
  const stored = Promise.withResolvers<Record<string, unknown>>();
  const set = vi.fn();
  vi.stubGlobal("browser", {
    storage: { local: { get: () => stored.promise, set } },
  });
  vi.resetModules();
  const { saveMatch, cachedMatch } = await import("../src/cache");
  const saving = saveMatch(sample, ebook);
  stored.resolve({
    'lookup:["one","an author","EBOOK"]': {
      version: 1,
      timestamp: Date.now(),
      titleId: null,
    },
  });
  await saving;
  expect(await cachedMatch(sample)).toEqual(ebook);
});

it("invalidates old positive and negative entries and rejects malformed links", async () => {
  const request = vi.fn(emptySearch);
  const lookup = await startBackground(request);
  const { lookupKey } = await import("../src/book");
  const timestamp = Date.now();
  await browser.storage.local.set({
    'lookup:["one","an author","EBOOK"]': {
      version: 1,
      timestamp,
      titleId: null,
    },
    ["lookup:" + lookupKey(sample)]: { version: 2, timestamp, match: null },
    ["lookup:" + lookupKey({ ...sample, title: "Two" })]: {
      version: 2,
      timestamp,
      match: ebook,
    },
    ["lookup:" + lookupKey({ ...sample, title: "Three" })]: {
      version: 3,
      timestamp,
      match: { titleId: "123", formats: ["MUSIC"] },
    },
  });
  vi.resetModules();
  await import("../src/background");
  for (const title of ["One", "Two", "Three"]) {
    expect(await lookup({ cacheOnly: { ...sample, title } })).toEqual({
      match: undefined,
    });
  }
  expect(await lookup(sample)).toBeNull();
  expect(request).toHaveBeenCalledOnce();
  expect(Object.keys(await browser.storage.local.get(null))).not.toContain(
    'lookup:["one","an author","EBOOK"]',
  );
});

it("shares a cached miss across formats only for the same complete title", async () => {
  const request = vi.fn(emptySearch);
  const lookup = await startBackground(request);
  await lookup(sample);
  expect(
    await lookup({ cacheOnly: { ...sample, format: "AUDIOBOOK" } }),
  ).toEqual({ match: null });
  for (const title of [
    "One (A Novel)",
    "One, Updated Edition",
    "One: A Study",
  ]) {
    expect(await lookup({ cacheOnly: { ...sample, title } })).toEqual({
      match: undefined,
    });
  }
  expect(request).toHaveBeenCalledOnce();
});
