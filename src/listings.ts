import { LIST_LOOKUP } from "./book";
import { readPlank, readTile, sameBook, type LibbyBook } from "./libby";
import { createIndicator } from "./row";

const listings = ".title-tile, .title-plank";
function readListing(element: Element) {
  return element.matches(".title-tile")
    ? readTile(element)
    : readPlank(element);
}

interface Listing {
  book: LibbyBook;
  anchor: Element;
  lookup?: Lookup;
  indicator?: HTMLAnchorElement;
}

interface Lookup {
  port?: browser.runtime.Port;
  subscribers: Set<Listing>;
  titleId?: string;
}

const components = new Map<Element, Listing>();
const lookups = new Map<string, Lookup>();

function lookupKey({ title, author, format }: LibbyBook) {
  return JSON.stringify([title, author, format]);
}

function showIndicator(listing: Listing) {
  const titleId = listing.lookup?.titleId;
  if (!titleId) return;
  listing.indicator ??= createIndicator(titleId, listing.book.title);
  if (listing.anchor.nextElementSibling === listing.indicator) return;
  // Libby offsets the status button within its column at different breakpoints.
  const style = getComputedStyle(listing.anchor);
  listing.indicator.style.transform = style.transform;
  listing.indicator.style.left = style.marginLeft;
  listing.anchor.after(listing.indicator);
}

function startLookup(book: LibbyBook) {
  const port = browser.runtime.connect({ name: LIST_LOOKUP });
  const lookup: Lookup = { port, subscribers: new Set() };
  port.onDisconnect.addListener(() => {
    lookup.port = undefined;
  });
  port.onMessage.addListener((message) => {
    if (!lookup.port) return;
    const { titleId } = message as { titleId: string | null };
    lookup.port = undefined;
    port.disconnect();
    if (!titleId) return;
    lookup.titleId = titleId;
    updateListings();
  });
  port.postMessage(book);
  return lookup;
}

function requestMatch(listing: Listing) {
  const key = lookupKey(listing.book);
  const lookup = lookups.get(key) ?? startLookup(listing.book);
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
    lookups.delete(lookupKey(listing.book));
  }
}

export function updateListings() {
  for (const [element, listing] of components) {
    const current =
      element.isConnected && element.matches(listings) && readListing(element);
    if (!current || !sameBook(current.book, listing.book)) {
      removeListing(element, listing);
      continue;
    }
    listing.anchor = current.anchor;
    showIndicator(listing);
  }
  for (const element of document.querySelectorAll(listings)) {
    if (components.has(element) || element.closest('[aria-hidden="true"]'))
      continue;
    const listing = readListing(element);
    if (!listing) continue;
    components.set(element, listing);
    viewport.observe(element);
  }
}
