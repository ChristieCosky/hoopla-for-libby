import { expect, it } from "vitest";
import {
  evaluateMatches,
  lookupKey,
  matchBook,
  type CatalogTitle,
} from "../src/book";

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

it.each([
  "The Sober Truth (A Study)",
  "THE SOBER TRUTH (A study!).",
  "The Sober Truth, Updated Edition",
  "The Sober Truth: Revised Edition",
  "The Sober Truth (Revised and Updated Edition)",
  "The Sober Truth — Expanded Edition",
  "The Sober Truth, Second Edition",
  "The Sober Truth, Third Edition",
  "The Sober Truth (2nd Edition)",
  "The Sober Truth, With a New Preface",
  "The Sober Truth, With a New Foreword",
  "The Sober Truth: With a New Introduction",
  "The Sober Truth, UPDATED EDITION, With a New Preface",
  "The Sober Truth: An Analysis of Human Behavior",
  "The Sober Truth: A Review of the Evidence",
])("matches a complete title and %s in either direction", (title) => {
  const extended = { ...book, title };
  expect(matchBook(book, [extended])?.titleId).toBe("1");
  expect(matchBook(extended, [book])?.titleId).toBe("1");
  expect(matchBook(book, [{ ...extended, author: "Jane Dodes" }])).toBeNull();
});

it.each([
  ["The Sober Truth (A Study)", "The Sober Truth (A Novel)"],
  ["The Sober Truth (A Study)", "The Sober Truth: A Novel"],
  ["The (Sober) Truth", "The Truth"],
  ["The Sober Truth, A Novel", "The Sober Truth"],
  ["The Sober Truth, Volume 2", "The Sober Truth"],
  ["The Sober Truth (Book 2)", "The Sober Truth"],
  ["The Sober Truth (II)", "The Sober Truth"],
  ["The Sober Truth (Vol.2)", "The Sober Truth"],
  ["The Sober Truth (The Complete Workbook)", "The Sober Truth"],
  ["The Sober Truth (A Study, Updated Edition)", "The Sober Truth (A Novel)"],
  ["The Sober Truth, Updated Edition of a Novel", "The Sober Truth"],
  ["The Sober Truth: Part 1", "The Sober Truth"],
  ["The Sober Truth, Book 1, Updated Edition", "The Sober Truth, Book 2"],
  ["The Sober Truth, 2", "The Sober Truth"],
  ["The Sober Truth, Second", "The Sober Truth"],
  ["The Sober Truth (Summary)", "The Sober Truth"],
  ["The Sober Truth (A Study Guide)", "The Sober Truth"],
  ["The Sober Truth: Companion Book, Updated Edition", "The Sober Truth"],
  ["The Sober Truth: Workbook (Revised Edition)", "The Sober Truth"],
  ["The Sober Truth: A Study, Updated Edition", "The Sober Truth: A Novel"],
])("keeps %s distinct from %s", (first, second) => {
  const query = { ...book, title: first };
  const hit = { ...book, title: second };
  expect(matchBook(query, [hit])).toBeNull();
  expect(matchBook(hit, [query])).toBeNull();
  expect(lookupKey(query)).not.toBe(lookupKey(hit));
});

it("matches a requested workbook across editions without dropping its identity", () => {
  const workbook = { ...book, title: "The Sober Truth: Workbook" };
  expect(
    matchBook(workbook, [
      { ...workbook, title: workbook.title + ", Updated Edition" },
    ])?.titleId,
  ).toBe("1");
  expect(matchBook(workbook, [book])).toBeNull();
});

it("retains an embedded parenthetical when comparing a subtitle", () => {
  const main = { ...book, title: "The (Sober) Truth" };
  expect(
    matchBook(main, [{ ...main, title: main.title + ": A Study" }])?.titleId,
  ).toBe("1");
  expect(
    matchBook(main, [{ ...main, title: "The Truth: A Study" }]),
  ).toBeNull();
});

it("ranks exact, edition, then subtitle within a format and retains all hits", () => {
  const edition = {
    ...book,
    title: "The Sober Truth, Updated Edition",
    titleId: "3",
  };
  const subtitle = {
    ...book,
    title: "The Sober Truth (A Study)",
    titleId: "2",
  };
  const exact = { ...book, titleId: "9" };
  const hits = [subtitle, edition, exact];
  const result = evaluateMatches(book, hits);
  expect(result.decisions.map((candidate) => candidate.titleMatch)).toEqual([
    "subtitle",
    "edition",
    "exact",
  ]);
  expect(result.match?.matches).toEqual([exact, edition, subtitle]);
  expect(matchBook(book, hits.reverse())).toEqual(result.match);
  expect(matchBook(book, [subtitle, edition])?.preferred).toEqual(edition);
  expect(
    matchBook(book, [exact, { ...subtitle, format: "EBOOK" }])?.titleId,
  ).toBe("2");
});

it.each(["Plato", "Aristotle", "Voltaire", "Osho"])(
  "requires the complete single-name credit %s on both sides",
  (author) => {
    const query = { ...book, author };
    expect(lookupKey(query)).not.toBe(
      lookupKey({ ...query, author: author + ", MD" }),
    );
    expect(
      matchBook(query, [{ ...query, author: author.toUpperCase() + "." }])
        ?.titleId,
    ).toBe("1");
    for (const other of [
      "Jane " + author,
      author + ", MD",
      author + ", Jane Doe",
      "John Smith; " + author,
      "Jane Doe & " + author,
      "Jane Doe and " + author,
    ]) {
      const hit = { ...book, author: other };
      expect(matchBook(query, [hit])).toBeNull();
      expect(matchBook(hit, [query])).toBeNull();
    }
  },
);

it.each([
  ["Doe, Jane Marie", "Jane Marie Doe"],
  ["Van der Meer, Jane", "Jane van der Meer"],
  ["Doe, Jane Marie; Smith, John", "John Smith"],
  ["Doe, Jane, Ph. D.", "Jane Doe"],
  ["Jane Doe & Mark Jones", "Mark Jones"],
  ["Jane Doe; Mark Jones", "Jane Doe"],
  ["Samuel Milham, MD", "Samuel Milham, M. D."],
])("matches %s to the complete name %s", (author, credit) => {
  expect(
    matchBook({ ...book, author }, [{ ...book, author: credit }])?.titleId,
  ).toBe("1");
});

it.each(["Jane Marie", "Doe", "Marie Doe", "Jane Doe", "Jane Smith"])(
  "does not infer %s from an inverted credit",
  (author) => {
    expect(
      matchBook({ ...book, author: "Doe, Jane Marie" }, [{ ...book, author }]),
    ).toBeNull();
  },
);

it("shares cache entries across formats but preserves the full title and author identity", () => {
  expect(lookupKey({ ...book, format: "EBOOK" })).toBe(lookupKey(book));
  for (const title of [
    book.title + " (A Study)",
    book.title + ", Updated Edition",
    book.title + ": A Study",
  ]) {
    expect(lookupKey({ ...book, title })).not.toBe(lookupKey(book));
  }
  expect(lookupKey({ ...book, author: "Jane Dodes" })).not.toBe(
    lookupKey(book),
  );
});
