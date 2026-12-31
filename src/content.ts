import { readDetail, sameBook } from "./libby";
import { updateListings, applyDetailMatch } from "./listings";
import { createRow, showMatch, showStatus } from "./row";
import type { Book, MatchLink } from "./book";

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
  let match: MatchLink | null | undefined;
  let rateLimited = false;
  try {
    const result: MatchLink | null | { rateLimited: true } =
      await browser.runtime.sendMessage(recheck ? { retry: book } : book);
    if (result && "rateLimited" in result) rateLimited = true;
    else match = result;
  } catch {
    match = undefined;
  }
  // Navigation may have started while the observer is still debouncing.
  updateDetail();
  if (current?.row !== row) return;
  if (match === undefined)
    showStatus(row, "failed", () => lookup(book, row, recheck), rateLimited);
  else {
    applyDetailMatch(book, match);
    if (match) showMatch(row, match);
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
