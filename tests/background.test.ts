import { it, expect, vi } from "vitest";
import type { Book } from "../src/book";

async function startBackground(request: typeof fetch, onConnect = vi.fn()) {
  const cache: Record<string, unknown> = {};
  let lookup!: (book: Book) => Promise<string | null>;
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
      session: {
        get: async (key: string) => ({ [key]: cache[key] }),
        set: async (items: object) => Object.assign(cache, items),
      },
    },
  });
  vi.stubGlobal("fetch", request);
  vi.resetModules();
  await import("../src/background");
  return (book: Book) => lookup(book);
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
  try {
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
      ...book,
      title: "Obsolete",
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
  } finally {
    vi.unstubAllGlobals();
  }
});

it("shares concurrent searches, retries errors and reuses session results after restart", async () => {
  const book: Book = {
    title: "The Calamity Club",
    author: "Kathryn Stockett",
    format: "AUDIOBOOK",
  };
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
  try {
    await expect(lookup(book)).rejects.toThrow("Offline");
    expect(
      await Promise.all([lookup(book), lookup({ ...book, format: "EBOOK" })]),
    ).toEqual(["19769978", null]);
    vi.resetModules();
    await import("../src/background");
    expect(await lookup(book)).toBe("19769978");
    expect(request).toHaveBeenCalledTimes(2);
  } finally {
    vi.unstubAllGlobals();
  }
});
