import { LIST_LOOKUP, lookupKey } from "./book";
import { readPlank, readTile, sameBook, type LibbyBook } from "./libby";
import { createIndicator } from "./row";

const listings = ".title-tile, .title-plank";
function readListing(element: Element) {
  return element.matches(".title-tile")
    ? readTile(element)
    : readPlank(element);
}

interface Listing {
  element: Element;
  book: LibbyBook;
  anchor: Element;
  lookup?: Lookup;
  indicator?: HTMLAnchorElement;
}

interface Lookup {
  port?: browser.runtime.Port;
  subscribers: Set<Listing>;
  result:
    | { status: "pending" | "missing" | "failed" }
    | { status: "matched"; titleId: string };
}

const components = new Map<Element, Listing>();
const lookups = new Map<string, Lookup>();

function refreshListing(listing: Listing) {
  const { element } = listing;
  const current =
    element.isConnected && element.matches(listings) && readListing(element);
  if (!current || !sameBook(current.book, listing.book)) {
    removeListing(element, listing);
    return;
  }
  listing.anchor = current.anchor;
  showIndicator(listing);
}

function showIndicator(listing: Listing) {
  if (listing.lookup?.result.status !== "matched") return;
  const titleId = listing.lookup.result.titleId;
  listing.indicator ??= createIndicator(titleId, listing.book.title);
  if (listing.anchor.previousElementSibling !== listing.indicator)
    listing.anchor.before(listing.indicator);
}

function startLookup(book: LibbyBook) {
  const port = browser.runtime.connect({ name: LIST_LOOKUP });
  const lookup: Lookup = {
    result: { status: "pending" },
    port,
    subscribers: new Set(),
  };
  port.onDisconnect.addListener(() => {
    if (lookup.port) lookup.result = { status: "failed" };
    lookup.port = undefined;
  });
  port.onMessage.addListener((message) => {
    if (!lookup.port) return;
    const { titleId } = message as { titleId?: string | null };
    lookup.port = undefined;
    port.disconnect();
    if (!titleId) {
      lookup.result = { status: titleId === null ? "missing" : "failed" };
      return;
    }
    lookup.result = { status: "matched", titleId };
    for (const listing of lookup.subscribers) refreshListing(listing);
  });
  port.postMessage(book);
  return lookup;
}

function requestMatch(listing: Listing) {
  const key = lookupKey(listing.book);
  const existing = lookups.get(key);
  const lookup =
    !existing || existing.result.status === "failed"
      ? startLookup(listing.book)
      : existing;
  lookups.set(key, lookup);
  lookup.subscribers.add(listing);
  listing.lookup = lookup;
  showIndicator(listing);
}

const viewport = new IntersectionObserver(
  (entries) => {
    for (const entry of entries) {
      const listing = components.get(entry.target);
      if (!entry.isIntersecting || !listing || listing.lookup) continue;
      viewport.unobserve(entry.target);
      requestMatch(listing);
    }
  },
  { rootMargin: "300px 0px" },
);

function removeListing(element: Element, listing: Listing) {
  components.delete(element);
  viewport.unobserve(element);
  listing.indicator?.remove();
  const lookup = listing.lookup;
  if (!lookup) return;
  lookup.subscribers.delete(listing);
  if (!lookup.subscribers.size) {
    lookup.port?.disconnect();
    lookup.port = undefined;
    const key = lookupKey(listing.book);
    if (lookups.get(key) === lookup) lookups.delete(key);
  }
}

export function updateListings() {
  for (const listing of components.values()) refreshListing(listing);
  for (const element of document.querySelectorAll(listings)) {
    if (components.has(element) || element.closest('[aria-hidden="true"]'))
      continue;
    const listing = readListing(element);
    if (!listing) continue;
    components.set(element, { element, ...listing });
    viewport.observe(element);
  }
}
