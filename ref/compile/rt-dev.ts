// 14 — the browser runtime's development half: the keys a development build creates each source under (DEV-2), and hot
// replacement (DEV-3): the program re-run under a memo when its entry's module is replaced, each live source's value
// carried by its key where its declaration's shape is unchanged. Everything here is behind Solid's `DEV`: against Solid's
// production build `key` is the call alone, and `hot` hands `main` back.
import { createMemo, createSignal, flush, getOwner, onCleanup, untrack, NotReadyError, DEV } from "solid-js";
import { $PROXY, $RECORD, snapshot } from "@solidjs/signals";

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

type Live = { shape: string; read: () => { v: unknown } | undefined };
export type Report = { carried: string[]; reset: [string, string][] };

/** One app's keys: its live sources, and the carry of a replacement in progress. `modules`: the app's instances, whose
 *  entries made inside the program are dropped when it is replaced (DEV-3b). */
export function devOf(modules: Map<unknown, unknown>) {
  const live = new Map<string, Set<Live>>();
  // a key's carried value, or why it has none (said only if the key is created again: one that is gone is not reset)
  let carry: Map<string, { shape: string; v: unknown } | { why: string }> | undefined;
  let report: Report = { carried: [], reset: [] };
  let running = 0;
  const made = new Set<unknown>();
  return {
    /** `__rt.key(k, shape, () => …)` (DEV-1b): a source's creating call under its key and shape. */
    key<T>(k: string, shape: string, f: () => T): T {
      if (!DEV) return f();
      const c = carry?.get(k);
      const kept = c && "shape" in c && c.shape === shape ? c : undefined;
      if (c) { carry!.delete(k); if (kept) report.carried.push(k); else report.reset.push([k, "why" in c ? c.why : "its declaration changed"]); }
      const was = seed; seed = kept ? { v: kept.v } : undefined;
      let out: T;
      try { out = f(); } finally { seed = was; }
      const get = (out as unknown as [Acc])[0];
      const me: Live = { shape, read: () => { try { const v = untrack(get); return { v: isStore(v) ? snapshot(v) : v }; } catch { return undefined; } } };
      let set = live.get(k); if (!set) live.set(k, set = new Set());
      const own = set; own.add(me);
      if (getOwner()) onCleanup(() => { own.delete(me); if (!own.size && live.get(k) === own) live.delete(k); });
      return out;
    },
    /** `__rt.module`: a module instance made while the program runs is the program's (DEV-3b). */
    made(k: unknown) { if (DEV && running) made.add(k); },
    /** The program, run by the hot boundary. */
    run<T>(f: () => T): T { running++; try { return f(); } finally { running--; } },
    /** DEV-3c, d: a replacement begins — every live source's value, by key; the program's module instances dropped. */
    begin() {
      report = { carried: [], reset: [] };
      carry = new Map();
      for (const [k, set] of live) {
        if (set.size > 1) { carry.set(k, { why: `${set.size} instances: an instance has no identity across a re-run` }); continue; }
        const [one] = set; const r = one.read();
        carry.set(k, r ? { shape: one.shape, v: r.v } : { why: "it had no value yet" });
      }
      for (const k of made) modules.delete(k);
      made.clear();
    },
    /** DEV-3e: the replacement's flush is over; what was carried and what was reset. */
    end(): Report { carry = undefined; const r = report; report = { carried: [], reset: [] }; return r; },
  };
}
export type Dev = ReturnType<typeof devOf>;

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
