// @vitest-environment jsdom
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

it("verifies The Happiness Trap on Hoopla when FilterSearch omits the ebook", async () => {
  const book: Book = {
    title: "The Happiness\u00a0Trap",
    author: "Russ Harris",
    format: "EBOOK",
  };
  const metadata = {
    "@type": "Book",
    name: "The Happiness Trap",
    author: [{ name: "Dr. Russ Harris" }],
    bookFormat: "https://schema.org/EBook",
    url: "https://www.hoopladigital.com/ebook/the-happiness-trap/17174614",
  };
  const request = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        data: {
          search: {
            found: 124,
            hits: [
              {
                title: "Spontaneous Happiness",
                primaryArtist: { name: "Andrew Weil, M. D." },
                kind: { name: "EBOOK" },
                titleId: "13259814",
              },
            ],
          },
        },
      }),
    )
    .mockResolvedValueOnce(
      new Response(
        `<script type="application/ld+json">${JSON.stringify(metadata)}</script>`,
      ),
    );
  const lookup = await startBackground(request);
  try {
    expect(await lookup({ ...book, format: "AUDIOBOOK" })).toBeNull();
    expect(await lookup({ ...book, author: "Another Harris" })).toBeNull();
    expect(request).toHaveBeenCalledTimes(1);
    expect(await lookup(book)).toBe("17174614");
    expect(request).toHaveBeenLastCalledWith(
      "https://www.hoopladigital.com/title/17174614",
      expect.objectContaining({ credentials: "omit" }),
    );
    request.mockResolvedValueOnce(new Response("", { status: 404 }));
    expect(await lookup(book)).toBeNull();
    request.mockResolvedValueOnce(
      new Response(
        `<script type="application/ld+json">${JSON.stringify({ ...metadata, author: [{ name: "Another Harris" }] })}</script>`,
      ),
    );
    expect(await lookup(book)).toBeNull();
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
