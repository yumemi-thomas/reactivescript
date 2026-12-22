// AC-1m: an action's await of a commit-settled promise is a commit point. Shared by the three runtimes (rt.ts, the
// test renderer's; rt-web.ts; rt-server.ts, whose actions do not run but whose `settle` keeps the mark).
import { collecting } from "./cleanup.ts";
/** AC-1m (R-h): a promise that settles only when a transition commits (a router's `navigate`: its promise settles when
 *  the new matches commit) carries `COMMIT_SETTLED`, a registered symbol, so a JS library marks it without importing RX.
 *  An action holds its writes until it ends; if one of them mounts a reader of what such a promise waits on, the two
 *  transitions join and each waits for the other. So an action's `await` of a marked promise is a commit point: the
 *  action's writes so far commit (its transition ends there), and the rest of its body runs as a new transition once
 *  the promise settles. An `await` of any other value is a plain yield of the one transition, as before. */
export const COMMIT_SETTLED: unique symbol = Symbol.for("rx.settlesAtCommit") as any;
/** The promise `q` made from `p` settles when `p` does: it carries `p`'s mark. */
export const marked = (p: unknown, q: Promise<unknown>): Promise<unknown> => {
  if (commitSettled(p)) (q as any)[COMMIT_SETTLED] = true;
  const child = boundaries.get(p as object);
  if (child) boundaries.set(q, child);
  return q;
};
export const commitSettled = (v: unknown): boolean => v !== null && (typeof v === "object" || typeof v === "function") && (v as any)[COMMIT_SETTLED] === true;
// A caller may already be waiting when a nested action reaches its first
// commit point. Only callers awaiting that action need the notification.
const SPLIT = Symbol("split");
type Boundary = { through?: Boundary; reached?: boolean; signal?: Promise<symbol>; notify?: () => void };
const boundaries = new WeakMap<object, Boundary>();
// A returned promise is adopted after the generator finishes. Its caller
// still needs the same signal as if the generator had awaited it.
function observe(value: unknown): unknown {
  if (commitSettled(value)) return SPLIT;
  const child = boundaries.get(value as object);
  if (!child) return value;
  // A wrapper may still be waiting after its child has resumed. Follow
  // the live chain, retaining each link's *next* signal for later commits.
  const signals: unknown[] = [value];
  const seen = new Set<Boundary>();
  for (let b: Boundary | undefined = child; b && !seen.has(b); b = b.through) {
    if (b.reached) return SPLIT;
    seen.add(b);
    const link = b;
    link.signal ??= new Promise<symbol>(resolve => {
      const notify = () => {
        if (link.notify !== notify) return;
        link.signal = undefined;
        link.notify = undefined;
        resolve(SPLIT);
      };
      link.notify = notify;
    });
    signals.push(link.signal);
  }
  return Promise.race(signals);
}
type Resume = { err: boolean; v: unknown };
/** One transition's slice of an action's body: it drives the body's generator until it returns, or until it yields a
 *  commit-settled promise, which it answers instead of yielding (the transition then ends). */
function* actionSlice(it: Generator<unknown, unknown, unknown>, resume: Resume): Generator<unknown, { split?: unknown; value?: unknown }, unknown> {
  let r = resume.err ? it.throw(resume.v) : it.next(resume.v);
  while (!r.done) {
    const pending = observe(r.value);
    if (pending === SPLIT) return { split: r.value };
    let v: unknown, err = false;
    try { v = yield pending; } catch (e) { err = true; v = e; }
    if (v === SPLIT) return { split: r.value };
    r = err ? it.throw(v) : it.next(v);
  }
  return { value: r.value };
}
// EF-5a: what an action or an async handler acquires is its own, though an effect's run launched it: the work outlives the run.
// Ordinary async handlers suspend without opening an action transition. Like an action's, their body runs to its end
// whoever leaves meanwhile (CP-4g): a region owns what it set up, not the work somebody asked for.
export function task(gen: (...a: unknown[]) => Generator<unknown, unknown, unknown>) {
  return (...args: unknown[]) => collecting(undefined, async () => {
    const it = gen(...args);
    let r = it.next();
    while (!r.done) {
      let value;
      try { value = await r.value; } catch (e) { r = it.throw(e); continue; }
      r = it.next(value);
    }
    return r.value;
  });
}

// `opened` runs once the first slice has: see `ownChange` in effect.ts (DV-35).
export function sliced(action: (gen: any) => (...a: any[]) => Promise<any>, gen: (...a: unknown[]) => Generator<unknown, unknown, unknown>, opened: () => void): (...a: unknown[]) => Promise<unknown> {
  const slice = action(actionSlice as any) as (it: Generator<unknown, unknown, unknown>, r: Resume) => Promise<{ split?: unknown; value?: unknown }>;
  return (...a: unknown[]) => collecting(undefined, () => {
    const it = gen(...a);
    const boundary: Boundary = {};
    const signal = (value: unknown) => {
      boundary.through = boundaries.get(value as object);
      boundary.reached = !boundary.through;
      // Propagation through Solid's action can take another microtask.
      // A child that has resumed in the meantime no longer needs us to
      // release a caller's writes. Keep waiting for its next commit.
      if (boundary.through && boundary.notify) {
        const pending = observe(value);
        if (pending !== SPLIT) {
          const notify = boundary.notify;
          Promise.resolve(pending).then(v => { if (v === SPLIT) notify(); }, () => {});
          return;
        }
      }
      boundary.notify?.();
    };
    const clear = () => {
      boundary.reached = false;
      boundary.through = undefined;
    };
    const adopt = (value: unknown) => {
      signal(value);
      return Promise.resolve(value).finally(clear);
    };
    const drive = (r: Resume): Promise<unknown> => slice(it, r).then(out => {
      if (!("split" in out)) {
        const pending = observe(out.value);
        if (pending === SPLIT) return adopt(out.value);
        if (pending === out.value) return out.value;
        return Promise.resolve(pending).then(v => v === SPLIT ? adopt(out.value) : v);
      }
      signal(out.split);
      const resume = (err: boolean, v: unknown) => {
        // An await begun after this commit must not observe an old signal.
        clear();
        return drive({ err, v });
      };
      return Promise.resolve(out.split).then(v => resume(false, v), e => resume(true, e));
    });
    const result = drive({ err: false, v: undefined });
    opened();
    boundaries.set(result, boundary);
    return result;
  });
}
