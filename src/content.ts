import { readDetail, sameBook } from "./libby";
import { updateListings, applyDetailMatch } from "./listings";
import { createRow, showMatch, showStatus } from "./row";
import type { Book } from "./book";

let current: { book: Book; row: HTMLElement } | undefined;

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

async function lookup(book: Book, row: HTMLElement, recheck = false) {
  showStatus(row, "checking");
  let titleId: string | null | undefined;
  try {
    titleId = await browser.runtime.sendMessage(
      recheck ? { retry: book } : book,
    );
  } catch {
    titleId = undefined;
  }
  // Navigation may have started while the observer is still debouncing.
  updateDetail();
  if (current?.row !== row) return;
  if (titleId === undefined)
    showStatus(row, "failed", () => lookup(book, row, recheck));
  else {
    applyDetailMatch(book, titleId);
    if (titleId) showMatch(row, titleId);
    else showStatus(row, "missing", () => lookup(book, row, true));
  }
}

function isExtensionChange(change: MutationRecord) {
  if (current?.row.contains(change.target)) return true;
  if (
    change.target instanceof Element &&
    change.target.closest(".hoopla-indicator")
  )
    return true;
  return (
    change.type === "childList" &&
    [...change.addedNodes, ...change.removedNodes].every(
      (node) =>
        node instanceof Element &&
        node.matches(".hoopla-indicator, .hoopla-lookup"),
    )
  );
}

let timer: number;
new MutationObserver((changes) => {
  if (changes.every(isExtensionChange)) return;
  window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    updateDetail();
    updateListings();
  }, 80);
}).observe(document.body, {
  subtree: true,
  childList: true,
  characterData: true,
  attributes: true,
  attributeFilter: ["aria-hidden", "class"],
});
updateDetail();
updateListings();
