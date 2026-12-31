import { LIST_LOOKUP, lookupKey, type Book, type MatchLink } from "./book";
import {
  isTagListing,
  readPlank,
  readTile,
  sameBook,
  type LibbyBook,
} from "./libby";
import { createIndicator, type Availability } from "./row";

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
  lookup: Lookup;
  indicator?: HTMLElement;
  observed: boolean;
}

interface Lookup {
  port?: browser.runtime.Port;
  subscribers: Set<Listing>;
  result: Availability;
  cacheRead?: Promise<void>;
}

const components = new Map<Element, Listing>();
const lookups = new Map<string, Lookup>();

function showIndicator(listing: Listing) {
  const { lookup, anchor, indicator } = listing;
  if (
    indicator?.dataset.status !== lookup.result.status ||
    (lookup.result.status === "available" &&
      (!indicator
        ?.getAttribute("href")
        ?.endsWith("/" + lookup.result.match.titleId) ||
        indicator.dataset.formats !== lookup.result.match.formats.join(",")))
  ) {
    const control = createIndicator(lookup.result, listing.book.title, () => {
      void checkListing(listing);
    });
    // Share Libby's sizing, padding and alignment with the adjacent control.
    control.classList.add(
      anchor.matches(".title-tile-status")
        ? "title-tile-status"
        : "title-plank-actions",
    );
    indicator?.remove();
    listing.indicator = control;
  }
  if (listing.indicator && anchor.previousElementSibling !== listing.indicator)
    anchor.before(listing.indicator);
}

function setResult(lookup: Lookup, result: Availability) {
  lookup.result = result;
  for (const listing of lookup.subscribers) refreshListing(listing);
}

function matchResult(match: MatchLink | null): Availability {
  return match ? { status: "available", match } : { status: "missing" };
}

export function applyDetailMatch(book: Book, match: MatchLink | null) {
  const lookup = lookups.get(lookupKey(book));
  if (lookup && !lookup.port) setResult(lookup, matchResult(match));
}

async function readCache(book: Book, lookup: Lookup) {
  const response = await browser.runtime
    .sendMessage({ cacheOnly: book })
    .catch(() => undefined);
  lookup.cacheRead = undefined;
  if (lookup.result.status !== "unchecked") return;
  setResult(
    lookup,
    response?.match === undefined
      ? { status: "unchecked" }
      : matchResult(response.match),
  );
}

async function checkListing(listing: Listing) {
  const { lookup } = listing;
  if (lookup.cacheRead) {
    await lookup.cacheRead;
    if (lookup.result.status !== "unchecked") return;
  }
  if (components.get(listing.element) === listing && refreshListing(listing))
    requestMatch(listing);
}

function requestMatch(listing: Listing) {
  const { book, lookup } = listing;
  const { status } = lookup.result;
  if (status === "checking" || status === "available") return;
  const port = browser.runtime.connect({ name: LIST_LOOKUP });
  lookup.port = port;
  setResult(lookup, { status: "checking" });
  port.onDisconnect.addListener(() => {
    if (lookup.port !== port) return;
    lookup.port = undefined;
    setResult(lookup, { status: "failed" });
  });
  port.onMessage.addListener((message) => {
    if (lookup.port !== port) return;
    lookup.port = undefined;
    port.disconnect();
    const { match, rateLimited } = message as {
      match?: MatchLink | null;
      rateLimited?: boolean;
    };
    setResult(
      lookup,
      match === undefined
        ? { status: "failed", rateLimited }
        : matchResult(match),
    );
  });
  port.postMessage({ book, retry: status !== "unchecked" });
}

const viewport = new IntersectionObserver(
  (entries) => {
    for (const entry of entries) {
      const listing = components.get(entry.target);
      if (!entry.isIntersecting || !listing || !refreshListing(listing))
        continue;
      if (listing.observed) requestMatch(listing);
    }
  },
  { rootMargin: "300px 0px" },
);

function removeListing(listing: Listing) {
  const { element, lookup } = listing;
  components.delete(element);
  viewport.unobserve(element);
  listing.indicator?.remove();
  lookup.subscribers.delete(listing);
  if (!lookup.subscribers.size) {
    const port = lookup.port;
    lookup.port = undefined;
    port?.disconnect();
    lookups.delete(lookupKey(listing.book));
  }
}

function refreshListing(listing: Listing) {
  const { element } = listing;
  const current =
    element.isConnected && element.matches(listings) && readListing(element);
  if (!current || !sameBook(current.book, listing.book)) {
    removeListing(listing);
    return false;
  }
  listing.anchor = current.anchor;
  const automatic =
    isTagListing(element) &&
    !listing.lookup.cacheRead &&
    listing.lookup.result.status === "unchecked";
  if (automatic !== listing.observed) {
    listing.observed = automatic;
    if (automatic) viewport.observe(element);
    else viewport.unobserve(element);
  }
  showIndicator(listing);
  return true;
}

export function updateListings() {
  for (const listing of components.values()) refreshListing(listing);
  for (const element of document.querySelectorAll(listings)) {
    if (components.has(element) || element.closest('[aria-hidden="true"]'))
      continue;
    const metadata = readListing(element);
    if (!metadata) continue;
    const key = lookupKey(metadata.book);
    let lookup = lookups.get(key);
    if (!lookup) {
      lookup = {
        subscribers: new Set(),
        result: { status: "unchecked" },
      };
      lookups.set(key, lookup);
      lookup.cacheRead = readCache(metadata.book, lookup);
    }
    const listing = { element, ...metadata, lookup, observed: false };
    components.set(element, listing);
    lookup.subscribers.add(listing);
    refreshListing(listing);
  }
}
