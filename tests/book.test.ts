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
  expect(matchBook(book, [{ ...book, title, author }])).toBe("1");
});

it("accepts a subtitle on the Libby side", () => {
  expect(
    matchBook({ ...book, title: "The Sober Truth: A Study" }, [book]),
  ).toBe("1");
});

it("prefers an exact title among similar books", () => {
  expect(
    matchBook(book, [
      { ...book, title: "The Sober Truth: A Study", titleId: "2" },
      book,
    ]),
  ).toBe("1");
});

it("rejects conflicting subtitles, authors, formats and partial titles", () => {
  const query = { ...book, title: "The Sober Truth: A Study" };
  expect(
    matchBook(query, [
      { ...query, author: "Jane Dodes" },
      { ...query, format: "EBOOK" },
      { ...query, title: "The Sober Truth: Another Study" },
      { ...query, title: "Sober Truth" },
    ]),
  ).toBeNull();
});

it("rejects ambiguous editions and empty results", () => {
  expect(matchBook(book, [book, { ...book, titleId: "2" }])).toBeNull();
  expect(matchBook(book, [])).toBeNull();
});
