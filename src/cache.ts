import { lookupKey, type Book } from "./book";

const VERSION = 1;
const MAX_ENTRIES = 2000;
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const PREFIX = "lookup:";

interface Entry {
  version: number;
  timestamp: number;
  titleId: string | null;
}

function valid(entry: Entry, now: number) {
  if (!Number.isSafeInteger(entry?.timestamp)) return false;
  const created = new Date(entry.timestamp);
  const today = new Date(now);
  return (
    entry?.version === VERSION &&
    (entry.titleId === null ||
      (typeof entry.titleId === "string" && /^\d+$/.test(entry.titleId))) &&
    entry.timestamp <= now &&
    now - entry.timestamp < MAX_AGE_MS &&
    created.getFullYear() === today.getFullYear() &&
    created.getMonth() === today.getMonth()
  );
}

// Load once per background lifetime. Insertion order keeps the oldest entry first.
const entries = new Map<string, Entry>();
const ready = browser.storage.local
  .get(null)
  .then((stored) => {
    const records = Object.entries(stored)
      .filter(([key]) => key.startsWith(PREFIX))
      .sort(([, a], [, b]) => a.timestamp - b.timestamp);
    for (const [key, entry] of records) entries.set(key, entry);
  })
  .catch(() => {});

export async function cachedMatch(book: Book) {
  await ready;
  const entry = entries.get(PREFIX + lookupKey(book));
  if (entry && valid(entry, Date.now())) return entry.titleId;
}

// Serialize storage changes so overlapping searches cannot undo an eviction.
let writes = ready;
export function saveMatch(book: Book, titleId: string | null) {
  const key = PREFIX + lookupKey(book);
  const previous = entries.get(key);
  if (previous && valid(previous, Date.now())) return writes;
  const entry = { version: VERSION, timestamp: Date.now(), titleId };
  entries.delete(key);
  entries.set(key, entry);
  const expired: string[] = [];
  for (const [oldest, candidate] of entries) {
    if (entries.size <= MAX_ENTRIES && valid(candidate, entry.timestamp)) break;
    entries.delete(oldest);
    expired.push(oldest);
  }
  writes = writes
    .then(async () => {
      if (expired.length) await browser.storage.local.remove(expired);
      await browser.storage.local.set({ [key]: entry });
    })
    .catch(() => {});
  return writes;
}
