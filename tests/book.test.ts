import { expect, it } from "vitest";
import { matchBook, type CatalogTitle } from "../src/book";

const book: CatalogTitle = {
  title: "The Sober Truth",
  author: "Lance Dodes",
  format: "AUDIOBOOK",
  titleId: "1",
};

it.each([
  ["The Sober Truth", "Lance Dodes"],
  ["THE sober   truth", "lance DODES"],
  ["The Sober-Truth!", "Lance Dodes."],
  ["The Sober Truth: A Study", "Lance Dodes"],
  ["The Sober Truth — A Study", "Lance Dodes"],
])("matches %s by %s", (title, author) => {
  expect(matchBook(book, [{ ...book, title, author }])?.titleId).toBe("1");
});

it("accepts a subtitle on the Libby side", () => {
  expect(
    matchBook({ ...book, title: "The Sober Truth: A Study" }, [book])?.titleId,
  ).toBe("1");
});

it.each(["Dr. Lance Dodes", "Lance Dodes, M.D.", "Lance B. Dodes"])(
  "matches the full name with %s",
  (author) => {
    expect(matchBook(book, [{ ...book, author }])?.titleId).toBe("1");
  },
);

it("rejects different authors, conflicting initials", () => {
  const query = { ...book, author: "Lance B. Dodes" };
  for (const hit of [
    { ...query, author: "Lance C. Dodes" },
    { ...query, author: "Dr. Lawrence Dodes" },
    { ...query, author: "Lance Dodes Jr." },
  ]) {
    expect(matchBook(query, [hit])).toBeNull();
  }
});

it("prefers an exact title among similar books", () => {
  expect(
    matchBook(book, [
      { ...book, title: "The Sober Truth: A Study", titleId: "2" },
      book,
    ])?.titleId,
  ).toBe("1");
});

it("rejects conflicting subtitles, authors and partial titles", () => {
  const query = { ...book, title: "The Sober Truth: A Study" };
  expect(
    matchBook(query, [
      { ...query, author: "Jane Dodes" },
      { ...query, title: "The Sober Truth: Another Study" },
      { ...query, title: "Sober Truth" },
    ]),
  ).toBeNull();
});

it("rejects empty results", () => {
  expect(matchBook(book, [])).toBeNull();
});

it.each([
  ["Adam Morgan, Mark Barden", "Adam Morgan"],
  ["Arvind Narayanan, Sayash Kapoor", "Sayash Kapoor"],
  ["Richard Boyatzis, Melvin L. Smith, Ellen Van Oosten", "Melvin Smith"],
  ["Jeff Patton, Peter  Economy", "Peter Economy"],
  ["Jane Doe", "John Smith, Jane Doe"],
  ["Doe, Jane", "Jane Doe"],
  ["Jane Doe", "Doe, Jane"],
  ["Doe, Jane A.", "Jane Doe"],
  ["Doe, Jane; Smith, John", "John Smith"],
  ["Dr. Jane O’Neil, Ph. D.", "Jane O'Neil"],
  ["Jane Doe and John Smith", "John Smith"],
])("matches individual credits %s and %s", (author, credit) => {
  expect(
    matchBook({ ...book, author }, [{ ...book, author: credit }])?.titleId,
  ).toBe("1");
});

it.each([
  "Dodes",
  "Lance",
  "Lawrence Dodes",
  "Lance Dodes Jr.",
  "Lance Dodeson",
  "Dodes, James",
  "Lance Dodes, Mark Brown",
  "Jane Dodeson",
  "Dodes, John; Smith, Jane",
])("requires a full credited name against %s", (author) => {
  expect(
    matchBook({ ...book, author: "Jane Dodes" }, [{ ...book, author }]),
  ).toBeNull();
});

it.each([
  "Summary of The Sober Truth",
  "The Sober Truth: A Study Guide",
  "The Sober Truth — Companion Book",
  "The Sober Truth: Summary and Analysis",
  "The Sober Truth: Workbook",
])("rejects derivative titles such as %s", (title) => {
  expect(matchBook(book, [{ ...book, title }])).toBeNull();
  expect(matchBook({ ...book, title }, [book])).toBeNull();
});

it.each(["EBOOK", "AUDIOBOOK"] as const)(
  "retains both formats for Libby %s and prefers the exact ebook",
  (format) => {
    const query = { ...book, format };
    const ebook = { ...book, format: "EBOOK" as const, titleId: "9" };
    const relaxed = { ...ebook, title: book.title + ": A Study", titleId: "1" };
    const audio = { ...book, titleId: "2" };
    for (const hit of [ebook, audio]) {
      expect(matchBook(query, [hit])?.formats).toEqual([hit.format]);
    }
    const hits = [audio, relaxed, ebook, ebook];
    const match = matchBook(query, hits);
    expect(match).toMatchObject({
      matches: [ebook, relaxed, audio],
      formats: ["EBOOK", "AUDIOBOOK"],
      preferred: ebook,
      titleId: "9",
      url: "https://www.hoopladigital.com/title/9",
    });
    expect(matchBook(query, hits.reverse())).toEqual(match);
    expect(matchBook(query, [audio, relaxed])?.preferred).toEqual(relaxed);
  },
);

it("breaks ties independently of hit order, without inferring edition age", () => {
  const first = { ...book, titleId: "11567957" };
  const second = { ...book, titleId: "20184932" };
  expect(matchBook(book, [second, first])?.preferred).toEqual(first);
  expect(matchBook(book, [first, second])?.preferred).toEqual(first);
});

it("rejects unsupported formats even when title and author agree", () => {
  const unsupported = { ...book, format: "MUSIC" } as unknown as CatalogTitle;
  expect(matchBook(book, [unsupported])).toBeNull();
});
