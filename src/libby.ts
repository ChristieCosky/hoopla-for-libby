import type { Book } from "./book";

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
  const format = cover?.classList.contains("data-format_book")
    ? "EBOOK"
    : cover?.classList.contains("data-format_audiobook")
      ? "AUDIOBOOK"
      : undefined;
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
