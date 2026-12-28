import type { Book } from "./book";

export interface LibbyBook extends Book {
  id?: string;
}

export function sameBook(first: LibbyBook, second: LibbyBook) {
  return (
    first.id === second.id &&
    first.title === second.title &&
    first.author === second.author &&
    first.format === second.format
  );
}

function readFormat(element: Element | null, prefix = "data-format_") {
  const book = element?.classList.contains(prefix + "book");
  const audio = element?.classList.contains(prefix + "audiobook");
  if (book !== audio) return book ? "EBOOK" : "AUDIOBOOK";
}

function readListing(
  element: Element,
  component: string,
  anchor: Element | null,
  format: Book["format"] | undefined,
) {
  const titleElement = element.querySelector(`.${component}-title`);
  const title = titleElement?.textContent?.trim();
  const author = element
    .querySelector(`.${component}-author`)
    ?.textContent?.trim();
  if (!title || !author || !format || !anchor) return;
  const id =
    element.className.match(/(?:^|\s)data-title_(\d+)(?=\s|$)/)?.[1] ??
    element
      .querySelector(".cover-box [data-cover-id]")
      ?.getAttribute("data-cover-id") ??
    undefined;
  // Libby inserts nonbreaking spaces in the visual title to avoid widows.
  const book: LibbyBook = {
    id,
    title: title.replaceAll("\u00a0", " "),
    author,
    format,
  };
  return { book, anchor };
}

export function isTagListing(element: Element) {
  return !!element.closest(".screen-tags-tag");
}

export function readTile(element: Element) {
  const format = readFormat(element, "data-title-tile-format_");
  const cover = readFormat(element.querySelector(".cover-box"));
  if (format && cover && format !== cover) return;
  return readListing(
    element,
    "title-tile",
    element.querySelector(".title-tile-status:not(.hoopla-indicator)"),
    format ?? cover,
  );
}

export function readPlank(element: Element) {
  return readListing(
    element,
    "title-plank",
    element.querySelector(
      ".title-plank-gutter > .title-plank-actions:not(.hoopla-indicator)",
    ),
    readFormat(element.querySelector(".cover-box")),
  );
}

export function readDetail() {
  const detail = document.querySelector(
    '.screen-title-details:not([aria-hidden="true"], [aria-hidden="true"] *)',
  );
  if (!detail) return;
  const title = detail
    .querySelector("h1.screen-title-details-title")
    ?.textContent?.trim();
  const author = detail
    .querySelector(".screen-title-details-attribution")
    ?.textContent?.trim();
  const cover = detail.querySelector(
    ".screen-title-details-jacket > .cover-box",
  );
  const format = readFormat(cover);
  const action = detail.querySelector(
    '.title-details-actions-list > .title-actions-item > :is(a[href*="/request"], button) > span[role="text"]',
  );
  const anchor = action?.closest("li");
  if (
    !title ||
    !author ||
    !format ||
    !anchor ||
    !["Borrow", "Place Hold", "Notify Me"].includes(
      action?.textContent?.trim() ?? "",
    )
  )
    return;
  const book: Book = { title, author, format };
  return { book, anchor };
}
