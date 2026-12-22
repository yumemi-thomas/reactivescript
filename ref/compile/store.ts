import { DEV, untrack, reconcile } from "solid-js";

type Setter = (write: (draft: any) => unknown) => void;

// ST-4a, W-6: evaluate the updater once inside Solid's setter, against the
// draft including earlier writes in this change. Returning a fresh list to
// the setter would replace its rows even when the keys match.
export function rootWrite(setStore: Setter, name: string, key?: string) {
  return (v: unknown) => setStore(draft => {
    const next = typeof v === "function" ? v(draft) : v;
    if (key === undefined) return next;
    duplicateKeys(name, key, next === undefined ? draft : next);
    if (next === undefined || next === draft) return; // mutated in place
    return reconcile(next, key)(draft);
  });
}

export function pathWrite(setStore: Setter) {
  return (keys: (string | number)[], v: unknown) => setStore(draft => {
    let o = draft;
    for (const k of keys.slice(0, -1)) o = o[k];
    const last = keys[keys.length - 1];
    o[last] = typeof v === "function" ? v(o[last]) : v;
  });
}

export function guessInto(setStore: Setter, name: string, key?: string) {
  const root = rootWrite(setStore, name, key), path = pathWrite(setStore);
  return (v: unknown, keys: (string | number)[] = []) => keys.length ? path(keys, v) : root(v);
}

/** 06 ST-4d (2026-12-12): in a development build (Solid's `DEV`), a keyed list given two rows with one key warns — the
 *  rows are one row to Solid, which keeps one row's region and state for both, or drops one. The checker refuses rows
 *  written out with one key; this reports the keys a run computes (a click, an answer). Nothing in a production build. */
export function duplicateKeys(name: string, key: string, v: unknown): void {
  if (!DEV || !Array.isArray(v)) return;
  untrack(() => {
    const seen = new Set<unknown>();
    for (const row of v as unknown[]) {
      const k = row !== null && typeof row === "object" ? (row as Record<string, unknown>)[key] : undefined;
      if (k === undefined) continue;
      if (seen.has(k)) { console.warn(`DUPLICATE_KEY (06 ST-4d): ${name} holds two rows with ${key} ${JSON.stringify(k)} — a keyed list keeps one row (its region and its state) for both, or drops one: give each row its own key`); return; }
      seen.add(k);
    }
  });
}
