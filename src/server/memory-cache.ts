/**
 * Short in-memory cache for expensive read-only aggregates (whole Sytex tables). Each instance of the app keeps its
 * own copy for a few seconds, so several screens opened at once share one database read instead of one each.
 * Concurrent callers share the same pending read; a failed read is not kept. The number of keys is bounded.
 */
type Entry = { expires: number; settled: boolean; value: Promise<unknown> };

const MAX_ENTRIES = 32;
const entries = new Map<string, Entry>();

export const SYNCED_CACHE_TTL_MS = 60_000;

/**
 * Returns the cached value of `key` while it is younger than `ttlMs`; otherwise loads it once.
 * `fresh` skips a finished value (the user pressed "Actualizar") but still joins a read already in progress.
 */
export function cached<T>(key: string, ttlMs: number, load: () => Promise<T>, fresh = false, now = Date.now()): Promise<T> {
  const hit = entries.get(key);
  if (hit && (!hit.settled || (!fresh && hit.expires > now))) return hit.value as Promise<T>;
  const entry: Entry = { expires: now + ttlMs, settled: false, value: Promise.resolve() };
  const value = load().then(
    (result) => { entry.settled = true; return result; },
    (error: unknown) => { if (entries.get(key) === entry) entries.delete(key); throw error; },
  );
  entry.value = value;
  entries.delete(key);
  entries.set(key, entry);
  while (entries.size > MAX_ENTRIES) {
    const oldest = entries.keys().next().value;
    if (oldest === undefined) break;
    entries.delete(oldest);
  }
  return value;
}

/** Forgets every key that starts with `prefix` (all of them when empty), e.g. after a Sytex synchronization. */
export function clearCache(prefix = ""): void {
  for (const key of [...entries.keys()]) if (key.startsWith(prefix)) entries.delete(key);
}

export function cacheSize(): number { return entries.size; }
