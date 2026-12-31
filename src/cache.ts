import { lookupKey, type Book, type MatchLink } from "./book";

const VERSION = 4;
const PREVIOUS_VERSION = 3;
const MAX_ENTRIES = 2000;
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const PREFIX = "lookup:";

interface Entry {
  version: number;
  timestamp: number;
  match: MatchLink | null;
}

function validMatch(match: MatchLink | null) {
  if (match === null) return true;
  if (typeof match?.titleId !== "string" || !/^\d+$/.test(match.titleId))
    return false;
  const { formats } = match;
  return (
    Array.isArray(formats) &&
    formats.length > 0 &&
    formats.length <= 2 &&
    formats.every((format) => format === "EBOOK" || format === "AUDIOBOOK") &&
    new Set(formats).size === formats.length
  );
}

function valid(entry: Entry, now: number) {
  if (!Number.isSafeInteger(entry?.timestamp)) return false;
  const created = new Date(entry.timestamp);
  const today = new Date(now);
  return (
    entry?.version === VERSION &&
    validMatch(entry.match) &&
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
    const records = Object.entries(stored).filter(([key]) =>
      key.startsWith(PREFIX),
    );
    const obsolete: string[] = [];
    const migrated: Record<string, Entry> = {};
    const now = Date.now();
    records.sort(([, a], [, b]) => a?.timestamp - b?.timestamp);
    for (const [key, entry] of records) {
      if (entry?.version === PREVIOUS_VERSION && entry.match) {
        const upgraded = { ...entry, version: VERSION };
        if (valid(upgraded, now)) {
          migrated[key] = upgraded;
          entries.set(key, upgraded);
          continue;
        }
      }
      if (valid(entry, now)) entries.set(key, entry);
      else obsolete.push(key);
    }
    return Promise.all([
      obsolete.length && browser.storage.local.remove(obsolete),
      Object.keys(migrated).length && browser.storage.local.set(migrated),
    ]);
  })
  .catch(() => {});

export async function cachedMatch(book: Book) {
  await ready;
  const entry = entries.get(PREFIX + lookupKey(book));
  if (entry && valid(entry, Date.now())) return entry.match;
}

// Serialize storage changes so overlapping searches cannot undo an eviction.
let writes = ready;
export async function saveMatch(book: Book, match: MatchLink | null) {
  await ready;
  const key = PREFIX + lookupKey(book);
  const entry = { version: VERSION, timestamp: Date.now(), match };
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
