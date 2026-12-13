// 14 — the browser runtime's development half: the keys a development build creates each source under (DEV-2), and hot
// replacement (DEV-3): the program re-run under a memo when its entry's module is replaced, each live source's value
// carried by its key and its instance (DEV-8) where its declaration's shape is unchanged. Everything here is behind Solid's
// `DEV`: against Solid's production build `key` is the call alone, `site` the component itself, `row` nothing,
// and `hot` hands `main` back.
import { createMemo, createSignal, flush, getOwner, onCleanup, untrack, NotReadyError, DEV } from "solid-js";
import { snapshot } from "solid-js";
import { $PROXY, $RECORD, createContext, getContext, setContext } from "@solidjs/signals";   // (Solid's internal API: a context on a named owner; a store's marks)

type Acc = () => unknown;
const isStore = (v: any): boolean => v !== null && typeof v === "object" && v[$PROXY] === v && v[$RECORD] === undefined;

/** DEV-3c: the value the source being created starts from — set by `key` around its creating call, taken (and cleared)
 *  by `source` or `question` as they begin. */
let seed: { v: unknown } | undefined;
/** `source`: its initial value, or the value carried for it. */
export function seeded(init: unknown): unknown {
  if (!seed) return init;
  const s = seed; seed = undefined; return s.v;
}
/** `question`: its options, the carried answer shown while it asks again (an atomic question; DEV-3c). */
export function seededQuestion<O extends { loadingValue?: unknown } | undefined>(opts: O, structured: boolean): O {
  if (!seed) return opts;
  const s = seed; seed = undefined;
  return structured ? opts : { ...opts, loadingValue: s.v } as O;
}

/** DEV-8: an instance's place — the site of the component it is in (`site`), or the item of the row of a `for` it is in
 *  (`row`), and the place of what that one is in. Kept on the instance's own owner through a context: a component of
 *  Solid's development build has an owner of its own, a row of `For` has one, and `setContext` adds none (DEV-4). */
type Seg = { up: Seg | null; site?: string; item?: unknown };
const SEG = createContext<Seg | null>(null, "rx instance");
const here = (): Seg | null => (getOwner() ? getContext(SEG) : null);
const mark = (seg: Omit<Seg, "up">): void => { const o = getOwner(); if (o) setContext(SEG, { up: getContext(SEG, o), ...seg }, o); };
const sites = new WeakMap<object, Map<string, unknown>>();
/** DEV-8a: `<S$n …/>`, an .rx component made at its site: the component itself, its owner marked with the site. One
 *  function per component and site, whichever instance asks. */
export function site<C extends (props: any) => unknown>(k: string, comp: C): C {
  if (!DEV || typeof comp !== "function") return comp;
  let by = sites.get(comp); if (!by) sites.set(comp, by = new Map());
  let w = by.get(k) as C | undefined;
  if (!w) {
    w = function (this: unknown, props: unknown) { mark({ site: k }); return comp.call(this, props); } as C;
    Object.defineProperty(w, "name", { value: comp.name });
    by.set(k, w);
  }
  return w;
}
/** DEV-8b: `__rt.row(item)`, the first statement of a `for`'s row: the row's owner (`For` makes one per row) marked with
 *  its item. */
export function row(item: unknown): void { if (DEV) mark({ item }); }
/** DEV-8c: a row's identity is its item's value — canonical JSON (keys sorted, a store's as its snapshot) — so the row of
 *  the same item is found wherever the list now puts it; an item with no such value (a function, a class instance, a
 *  cycle) has none. */
function fingerprint(item: unknown): string | undefined {
  const seen = new Set<object>();
  const c = (x: unknown): string => {
    if (x === undefined) return "undefined";
    if (typeof x === "function" || typeof x === "symbol") throw 0;
    if (typeof x === "bigint") return `${x}n`;
    if (x === null || typeof x !== "object") return JSON.stringify(x);
    if (seen.has(x)) throw 0;
    seen.add(x);
    let out: string;
    if (Array.isArray(x)) out = `[${x.map(c).join(",")}]`;
    else if (x instanceof Date) out = `Date(${x.getTime()})`;
    else {
      const proto = Object.getPrototypeOf(x); if (proto !== Object.prototype && proto !== null) throw 0;
      out = `{${Object.keys(x).sort().map(k => `${JSON.stringify(k)}:${c((x as Record<string, unknown>)[k])}`).join(",")}}`;
    }
    seen.delete(x); return out;
  };
  try { return untrack(() => c(isStore(item) ? snapshot(item as object) : item)); } catch { return undefined; }
}
/** DEV-8: an instance's path — its sites and rows from the program down, `null` where a row has no identity. */
function pathOf(seg: Seg | null, memo: Map<Seg, string | null>): string | null {
  if (!seg) return "";
  const m = memo.get(seg); if (m !== undefined) return m;
  const up = pathOf(seg.up, memo);
  let p: string | null = null;
  if (up !== null) {
    const own = seg.site !== undefined ? seg.site : (() => { const f = fingerprint(seg.item); return f === undefined ? null : `[${f}]`; })();
    p = own === null ? null : up ? `${up} > ${own}` : own;
  }
  memo.set(seg, p); return p;
}

type Live = { shape: string; seg: Seg | null; read: () => { v: unknown } | undefined };
export type Report = { carried: string[]; reset: [string, string][] };

/** One app's keys: its live sources, and the carry of a replacement in progress. `modules`: the app's instances, whose
 *  entries made inside the program are dropped when it is replaced (DEV-3b). */
export function devOf(modules: Map<unknown, unknown>) {
  const live = new Map<string, Set<Live>>();
  // an instance's carried value by key and path (DEV-8), or why it has none (said only if it is created again: one that
  // is gone is not reset)
  let carry: Map<string, { shape: string; v: unknown } | { why: string }> | undefined;
  let paths = new Map<Seg, string | null>();   // the replacement's paths, each computed once
  let several = new Set<string>();             // the keys of more than one live instance: said with their path
  const at = (k: string, p: string | null) => p === null ? `${k}@?` : `${k}@${p}`;
  const label = (k: string, p: string | null) => several.has(k) && p ? `${k} at ${p}` : k;
  let report: Report = { carried: [], reset: [] };
  let running = 0;
  const made = new Set<unknown>();
  return {
    /** `__rt.key(k, shape, () => …)` (DEV-1b): a source's creating call under its key and shape. */
    key<T>(k: string, shape: string, f: () => T): T {
      if (!DEV) return f();
      const seg = here();
      const p = carry ? pathOf(seg, paths) : null, full = at(k, p);
      const c = carry?.get(full);
      const kept = c && "shape" in c && c.shape === shape ? c : undefined;
      if (c) { carry!.delete(full); if (kept) report.carried.push(label(k, p)); else report.reset.push([label(k, p), "why" in c ? c.why : "its declaration changed"]); }
      const was = seed; seed = kept ? { v: kept.v } : undefined;
      let out: T;
      try { out = f(); } finally { seed = was; }
      const get = (out as unknown as [Acc])[0];
      const me: Live = { shape, seg, read: () => { try { const v = untrack(get); return { v: isStore(v) ? snapshot(v) : v }; } catch { return undefined; } } };
      let set = live.get(k); if (!set) live.set(k, set = new Set());
      const own = set; own.add(me);
      if (getOwner()) onCleanup(() => { own.delete(me); if (!own.size && live.get(k) === own) live.delete(k); });
      return out;
    },
    /** How many sources are live in this app now (a test's count: what a replacement disposed is not). */
    live(): number { let n = 0; for (const set of live.values()) n += set.size; return n; },
    /** `__rt.module`: a module instance made while the program runs is the program's (DEV-3b). */
    made(k: unknown) { if (DEV && running) made.add(k); },
    /** The program, run by the hot boundary. */
    run<T>(f: () => T): T { running++; try { return f(); } finally { running--; } },
    /** DEV-3c, d, DEV-8: a replacement begins — every live source's value, by key and instance path; the program's
     *  module instances dropped. */
    begin() {
      report = { carried: [], reset: [] };
      carry = new Map(); paths = new Map(); several = new Set();
      for (const [k, set] of live) {
        if (set.size > 1) several.add(k);
        const by = new Map<string, Live[]>();
        for (const me of set) { const full = at(k, pathOf(me.seg, paths)); let xs = by.get(full); if (!xs) by.set(full, xs = []); xs.push(me); }
        for (const [full, xs] of by) {
          if (full.endsWith("@?")) { carry.set(full, { why: "its row's item has no value to know it by" }); continue; }
          if (xs.length > 1) { carry.set(full, { why: `${xs.length} instances at one place: nothing tells them apart across a re-run` }); continue; }
          const r = xs[0].read();
          carry.set(full, r ? { shape: xs[0].shape, v: r.v } : { why: "it had no value yet" });
        }
      }
      for (const k of made) modules.delete(k);
      made.clear();
    },
    /** DEV-3e: the replacement's flush is over; what was carried and what was reset. */
    end(): Report { carry = undefined; paths = new Map(); const r = report; report = { carried: [], reset: [] }; return r; },
  };
}
export type Dev = ReturnType<typeof devOf>;
/** What `devOf` answers against Solid's production build (`DEV` undefined): a key is its call, nothing is live or carried,
 *  no instance is the program's — made without the carry, whose snapshot of a store would bring Solid's store engine
 *  into every production bundle (11 CP-4b, the runtime study's step 2). */
export const devOff = (): Dev => ({ key: <T>(_k: string, _shape: string, f: () => T): T => f(), live: () => 0, made() {}, run: <T>(f: () => T): T => f(), begin() {}, end: (): Report => ({ carried: [], reset: [] }) });

type Main = (rt: any) => () => unknown;
type ViteHot = { data: Record<string, any>; invalidate(message?: string): void };
type HotApp = { hot: Dev };
const failed = (read: Acc): unknown => { try { untrack(read); return undefined; } catch (e) { return e instanceof NotReadyError ? undefined : e ?? new Error("failed"); } };
type HotState = { wrapper: Main; replace(next: Main, h: ViteHot): void };

/** DEV-3a: the entry's `main`, mounted under the hot boundary — one function for every version of the module (kept in
 *  `import.meta.hot.data`), mounting the program under a `transparent` memo (it takes no hydration id, DEV-4) that reads
 *  which version is current. A later version replaces the program in every app it is mounted in (DEV-3b). */
export function hot(main: Main, h?: ViteHot | null): Main {
  if (!DEV) return main;
  const prior = h?.data?.rx as HotState | undefined;
  if (prior) { prior.replace(main, h!); return prior.wrapper; }
  const [current, setCurrent] = createSignal<{ main: Main }>({ main });
  const apps = new Map<HotApp, Acc>();
  const st: HotState = {
    wrapper: rt => () => {
      const view = createMemo(() => { const m = current().main; return untrack(() => (rt as HotApp).hot.run(() => m(rt)())); }, { transparent: true } as never) as Acc;
      apps.set(rt, view); if (getOwner()) onCleanup(() => apps.delete(rt));
      return view;
    },
    replace(next, vh) {
      const now = [...apps.keys()];
      try {
        for (const a of now) a.hot.begin();
        setCurrent({ main: next });
        flush();
        // a program that fails as it runs fails its memo: Solid hands the failure to the memo's readers, not to flush
        for (const view of apps.values()) { const e = failed(view); if (e) throw e; }
      } catch (e) {
        console.error("[rx] hot update failed; reloading the page (14 DEV-3f):", e);
        for (const a of now) a.hot.end();
        vh.invalidate("the replaced program failed as it ran");
        return;
      }
      for (const a of now) say(a.hot.end());
    },
  };
  if (h?.data) h.data.rx = st;
  return st.wrapper;
}
/** DEV-3d: once per replacement, what it carried and what it reset. */
function say(r: Report) {
  const reset = r.reset.map(([k, why]) => `${k} (${why})`);
  console.info(`[rx] hot update: kept ${r.carried.length} source${r.carried.length === 1 ? "" : "s"}${reset.length ? `; reset ${reset.join(", ")}` : ""}`);
}
