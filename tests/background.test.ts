import { afterEach, it, expect, vi } from "vitest";
import type { Book } from "../src/book";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("shares a fallback between concurrent lookups and drops disconnected consumers", async () => {
  const eligible = { ...sample, title: "One: A Novel" };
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
  const abandoned = list({ book: eligible });
  await vi.advanceTimersByTimeAsync(0);
  expect(request).toHaveBeenCalledOnce();
  for (const [disconnect] of port.onDisconnect.addListener.mock.calls)
    disconnect();
  initial.resolve(await emptySearch());
  await abandoned;
  expect(request).toHaveBeenCalledOnce();
  expect(await lookup({ cacheOnly: eligible })).toEqual({ match: undefined });
  const pending = Promise.all([
    lookup(eligible),
    lookup({ ...eligible, format: "AUDIOBOOK" }),
  ]);
  await vi.advanceTimersByTimeAsync(500);
  expect(await lookup({ cacheOnly: eligible })).toEqual({ match: undefined });
  await vi.advanceTimersByTimeAsync(500);
  const results = await pending;
  expect(results).toEqual([null, null]);
  expect(request).toHaveBeenCalledTimes(3);
  expect(await lookup({ cacheOnly: eligible })).toEqual({ match: null });
});

async function startBackground(
  request: typeof fetch,
  onConnect = vi.fn(),
  cache: Record<string, unknown> = {},
) {
  vi.useFakeTimers({ now: Date.now() });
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
  await vi.advanceTimersByTimeAsync(999);
  expect(request).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(1);
  expect(request).toHaveBeenCalledTimes(3);
  for (const [disconnect] of port.onDisconnect.addListener.mock.calls)
    disconnect();
  await abandoned;
  expect(port.postMessage).not.toHaveBeenCalled();
  gates[0].resolve(empty());
  await vi.advanceTimersByTimeAsync(500);
  expect(request).toHaveBeenCalledTimes(4);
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
  const results = Promise.all([
    lookup(book),
    lookup({ ...book, format: "EBOOK" }),
  ]);
  await vi.advanceTimersByTimeAsync(500);
  expect(await results).toEqual([audioMatch, audioMatch]);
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
  vi.setSystemTime(created);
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
  await vi.advanceTimersByTimeAsync(500);
  const expired = Promise.all([lookup(sample), lookup(miss)]);
  await vi.advanceTimersByTimeAsync(500);
  expect(await expired).toEqual([ebook, null]);
  expect(request).toHaveBeenCalledTimes(2);
});

it("evicts the oldest result when adding entry 2001", async () => {
  const request = vi.fn(emptySearch);
  const lookup = await startBackground(request);
  for (let index = 0; index <= 2000; index++) {
    const result = lookup({ ...sample, title: String(index) });
    await vi.advanceTimersByTimeAsync(500);
    await result;
  }
  const stored = await browser.storage.local.get(null);
  expect(Object.keys(stored)).toHaveLength(2000);
  await lookup({ ...sample, title: "1" });
  expect(request).toHaveBeenCalledTimes(2001);
  const evicted = lookup({ ...sample, title: "0" });
  await vi.advanceTimersByTimeAsync(500);
  await evicted;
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
  const shared = Promise.all([
    list({ book: sample }),
    lookup({ ...sample, title: "ONE", author: "Dr. An Author" }),
  ]);
  await vi.advanceTimersByTimeAsync(500);
  await shared;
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
  const retry = lookup({ retry: sample });
  await vi.advanceTimersByTimeAsync(500);
  expect(await retry).toBeNull();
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
  const retry = list({ book: sample, retry: true });
  await vi.advanceTimersByTimeAsync(500);
  await retry;
  expect(port.postMessage).toHaveBeenCalledWith({ match: ebook });
  expect(await read()).toEqual({ match: ebook });
  expect(await lookup(sample)).toEqual(ebook);
  expect(request).toHaveBeenCalledTimes(2);
  expect(Object.values(await browser.storage.local.get(null))).toEqual([
    expect.objectContaining({ timestamp: before + 1500, match: ebook }),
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

it("migrates only valid positive version 3 entries and preserves timestamps", async () => {
  const request = vi.fn(emptySearch);
  const { lookupKey } = await import("../src/book");
  const key = (title: string) => "lookup:" + lookupKey({ ...sample, title });
  const timestamp = Date.now();
  const lookup = await startBackground(request, vi.fn(), {
    [key("One")]: { version: 3, timestamp, match: ebook },
    [key("Two")]: { version: 3, timestamp, match: null },
    [key("Three")]: {
      version: 3,
      timestamp: timestamp - 7 * 86400000,
      match: ebook,
    },
  });
  expect(await lookup({ ...sample, format: "AUDIOBOOK" })).toEqual(ebook);
  expect(await browser.storage.local.get(null)).toEqual({
    [key("One")]: { version: 4, timestamp, match: ebook },
  });
  expect(request).not.toHaveBeenCalled();
});

it("spaces fast requests, shares the scheduler with manual refresh and caches a successful fallback", async () => {
  const starts: number[] = [];
  const request = vi.fn(async () => {
    starts.push(performance.now());
    return starts.length === 3
      ? Response.json({
          data: {
            search: {
              found: 1,
              hits: [
                {
                  title: "One",
                  titleId: "123",
                  primaryArtist: { name: sample.author },
                  kind: { name: "EBOOK" },
                },
              ],
            },
          },
        })
      : emptySearch();
  });
  const lookup = await startBackground(request);
  const book = { ...sample, title: "One: A Novel" };
  const first = lookup(book);
  const second = lookup({ retry: sample });
  await vi.advanceTimersByTimeAsync(999);
  expect(starts).toEqual([0, 500]);
  expect(await lookup({ cacheOnly: book })).toEqual({ match: undefined });
  await vi.advanceTimersByTimeAsync(1);
  expect(await Promise.all([first, second])).toEqual([ebook, null]);
  expect(await lookup(book)).toEqual(ebook);
  expect(starts).toEqual([0, 500, 1000]);
  expect(vi.getTimerCount()).toBe(0);
});

it("does not cache an intermediate miss after a failed fallback", async () => {
  const request = vi
    .fn(emptySearch)
    .mockResolvedValueOnce(await emptySearch())
    .mockResolvedValueOnce(new Response(null, { status: 503 }));
  const lookup = await startBackground(request);
  const book = { ...sample, title: "One: A Novel" };
  const result = expect(lookup(book)).rejects.toThrow("503");
  await vi.advanceTimersByTimeAsync(500);
  await result;
  expect(await lookup({ cacheOnly: book })).toEqual({ match: undefined });
  expect(request).toHaveBeenCalledTimes(2);
});

it.each([
  ["120", 120000],
  ["invalid", 60000],
  ["1.5", 60000],
  [null, 60000],
] as const)(
  "blocks queued requests and manual refresh during a %s cooldown",
  async (header, delayMs) => {
    const request = vi
      .fn(emptySearch)
      .mockResolvedValueOnce(await emptySearch())
      .mockResolvedValueOnce(
        new Response(null, {
          status: 429,
          headers: header ? { "Retry-After": header } : {},
        }),
      );
    const lookup = await startBackground(request);
    await lookup(sample);
    const limited = lookup({ ...sample, title: "Two" });
    const queued = lookup({ ...sample, title: "Three" });
    await vi.advanceTimersByTimeAsync(500);
    expect(await Promise.all([limited, queued])).toEqual([
      { rateLimited: true },
      { rateLimited: true },
    ]);
    expect(await lookup(sample)).toBeNull();
    expect(await lookup({ retry: sample })).toEqual({ rateLimited: true });
    expect(await lookup({ cacheOnly: { ...sample, title: "Two" } })).toEqual({
      match: undefined,
    });
    vi.resetModules();
    await import("../src/background");
    await vi.advanceTimersByTimeAsync(delayMs - 1);
    expect(await lookup({ retry: sample })).toEqual({ rateLimited: true });
    await vi.advanceTimersByTimeAsync(1);
    expect(request).toHaveBeenCalledTimes(2);
    expect(await lookup({ retry: sample })).toBeNull();
    expect(request).toHaveBeenCalledTimes(3);
  },
);

it("keeps the latest cooldown deadline across concurrent responses", async () => {
  const gates = Array.from({ length: 3 }, () =>
    Promise.withResolvers<Response>(),
  );
  const request = vi
    .fn()
    .mockImplementation(() => gates[request.mock.calls.length - 1].promise);
  const lookup = await startBackground(request);
  const results = ["One", "Two", "Three"].map((title) =>
    lookup({ ...sample, title }),
  );
  await vi.advanceTimersByTimeAsync(1000);
  const expiration = Date.now() + 90000;
  gates[0].resolve(
    new Response(null, {
      status: 429,
      headers: { "Retry-After": new Date(expiration).toUTCString() },
    }),
  );
  await vi.advanceTimersByTimeAsync(0);
  gates[1].resolve(
    new Response(null, { status: 429, headers: { "Retry-After": "2" } }),
  );
  gates[2].resolve(await emptySearch());
  expect(await Promise.all(results)).toEqual([
    { rateLimited: true },
    { rateLimited: true },
    null,
  ]);
  await vi.advanceTimersByTimeAsync(3000);
  expect(await lookup({ retry: sample })).toEqual({ rateLimited: true });
  expect(request).toHaveBeenCalledTimes(3);
});

it("drops a queued fallback when the last listing disconnects", async () => {
  const request = vi.fn(emptySearch);
  const onConnect = vi.fn();
  const lookup = await startBackground(request, onConnect);
  const createPort = () => ({
    name: "hoopla-list",
    onDisconnect: { addListener: vi.fn() },
    onMessage: { addListener: vi.fn() },
    postMessage: vi.fn(),
  });
  const book = { ...sample, title: "One: A Novel" };
  const ports = [createPort(), createPort()];
  const results = ports.map((port) => {
    onConnect.mock.calls[0][0](port);
    return port.onMessage.addListener.mock.calls[0][0]({ book });
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(request).toHaveBeenCalledOnce();
  expect(vi.getTimerCount()).toBe(1);
  for (const port of ports) {
    for (const [disconnect] of port.onDisconnect.addListener.mock.calls)
      disconnect();
  }
  await Promise.all(results);
  expect(vi.getTimerCount()).toBe(0);
  await vi.advanceTimersByTimeAsync(500);
  expect(request).toHaveBeenCalledOnce();
  expect(await lookup({ cacheOnly: book })).toEqual({ match: undefined });
});
