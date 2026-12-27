import { it, expect, vi } from "vitest";
import type { Book } from "../src/book";

async function startBackground(request: typeof fetch) {
  const cache: Record<string, unknown> = {};
  let lookup!: (book: Book) => Promise<string | null>;
  vi.stubGlobal("browser", {
    runtime: {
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
