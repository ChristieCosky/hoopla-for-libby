import { readDetail } from "./libby";
import { createRow, showMatch, showStatus } from "./row";
import type { Book } from "./book";

let current: { book: Book; row: HTMLElement } | undefined;

function sameBook(first: Book, second: Book) {
  return (
    first.title === second.title &&
    first.author === second.author &&
    first.format === second.format
  );
}

function updateDetail() {
  const detail = readDetail();
  if (current && (!detail || !sameBook(current.book, detail.book))) {
    current.row.remove();
    current = undefined;
  }
  if (!detail) return;
  if (current) {
    if (detail.anchor.nextElementSibling !== current.row)
      detail.anchor.after(current.row);
    return;
  }

  const row = createRow();
  current = { book: detail.book, row };
  detail.anchor.after(row);
  void lookup(detail.book, row);
}

async function lookup(book: Book, row: HTMLElement) {
  showStatus(row, "Checking…");
  let titleId: string | null | undefined;
  try {
    titleId = await browser.runtime.sendMessage(book);
  } catch {
    titleId = undefined;
  }
  // Navigation may have started while the observer is still debouncing.
  updateDetail();
  if (current?.row !== row) return;
  if (titleId === undefined)
    showStatus(row, "Lookup failed", () => lookup(book, row));
  else if (titleId) showMatch(row, titleId);
  else showStatus(row, "Not Found");
}

let timer: number;
new MutationObserver((changes) => {
  if (changes.every((change) => current?.row.contains(change.target))) return;
  window.clearTimeout(timer);
  timer = window.setTimeout(updateDetail, 80);
}).observe(document.body, {
  subtree: true,
  childList: true,
  characterData: true,
  attributes: true,
  attributeFilter: ["aria-hidden"],
});
updateDetail();
