// 02 C-3c: the effect-run breaker, for the runtimes that apply effects (rt-web.ts, rt.ts; the server applies none,
// 10 SV-2, and takes the same call). An effect whose apply — or what the apply calls, dispatches or sets off in a
// microtask — changes its own input runs again before the page gets a turn, for ever. C-3 refuses the ones a module's
// text shows; the rest (a handler prop, another module's action, a setter JavaScript made, a dispatch inside a helper, a
// word that states what is not so: spec/archive/known-limits-2026-11-29.md R2, R3, R7, R11, R12) are a run's to find.
// Solid's development build stops a synchronous one after 100,000 flushes ("Potential Infinite Loop Detected"), its
// production build does not, and neither sees one that goes through a microtask: the tab hangs.
//
// A turn of the page is a task of the event loop. `turn` counts them: a message is posted where the first apply of a
// turn runs (a MessageChannel's: a timer is clamped and, in a hidden tab, held back a second), and the turn is over when
// it is delivered. Each effect counts its applies within the turn. The one after the limit is not made — what it would
// write is not written, which is what ends the loop — and the effect says so, once. It is owed one run in the next
// turn, with what its inputs are then: an effect that was only busy (more changes in one turn than the limit, none of
// them its own) ends on its last value; one that meets the limit again in that turn feeds itself, and is not run again
// while its component lives.

/** How many times one effect's apply runs in one turn of the page (`createApp({ effectLoopLimit })` sets another). */
export const EFFECT_LOOP_LIMIT = 1000;
/** What the compiler says of an effect (11 CP-4b, `effect`'s last argument): where it is written, `<module>:<line>` (the
 *  module as a declaration is named, 10 SV-5a: by its path from its package, so no machine's path), then each input as
 *  written. Compiled code from before 2026-12-01 passes none, and its effect is named by its apply's text. */
export type EffectPlace = readonly string[];

let turn = 0, armed = false, port: { postMessage(m: unknown): void } | null | undefined;
const owed: (() => void)[] = [];
const next = () => {
  armed = false; turn++;
  // the runs owed from the turn before. One made here is made as a handler's call is, in a task of its own right: what
  // its apply throws is that run's, said as an uncaught error is, and the other effects' owed runs are still made
  if (owed.length) for (const f of owed.splice(0)) { try { f(); } catch (e) { setTimeout(() => { throw e; }, 0); } }
};
function arm(): void {
  if (armed) return; armed = true;
  if (port === undefined) {
    if (typeof MessageChannel === "function") { const c = new MessageChannel(); c.port1.onmessage = next; (c.port1 as { unref?: () => void }).unref?.(); port = c.port2; }   // (Node: the port does not keep the process)
    else port = null;
  }
  if (port) port.postMessage(0); else setTimeout(next, 0);
}

const ORDINALS = ["first", "second", "third", "fourth", "fifth"];
const brief = (x: unknown): string => {
  if (typeof x === "function") return "a function";
  if (x !== null && typeof x === "object") return Array.isArray(x) ? `a list of ${x.length}` : "a record";
  try { const s = JSON.stringify(x) ?? String(x); return s.length > 40 ? `${s.slice(0, 37)}…` : s; } catch { return String(x); }
};
/** The error: `EFFECT_LOOP [C-3c] <module>:<line>, effect (<inputs>): …`, its `code` "EFFECT_LOOP" and `effect` the place.
 *  `values`: a development build says what each input that moved went from and to; a production build names the inputs
 *  only — an error goes where errors are collected, and an input's value is the user's data. */
function loopError(limit: number, at: EffectPlace | undefined, apply: unknown, vals: unknown[], last: unknown[] | null, same: (a: unknown, b: unknown) => boolean, stopped: boolean, values: boolean): Error {
  const moved: string[] = [];
  if (last) for (let i = 0; i < vals.length; i++) if (!same(vals[i], last[i])) moved.push(`${at?.[i + 1] ?? `its ${ORDINALS[i] ?? `${i + 1}th`} input`}${values ? ` (${brief(last[i])} → ${brief(vals[i])})` : ""}`);
  const place = at?.length ? `${at[0]}, effect (${at.slice(1).join(", ")})` : `an effect compiled without its place (its apply: ${String(apply).replace(/\s+/g, " ").slice(0, 120)})`;
  const said = stopped
    ? `its apply ran ${limit} times again in the turn after it was stopped, and was about to run again, for ${moved.join(" and ") || "what it reads"}: it feeds itself, and is not run again while its component lives.`
    : `its apply ran ${limit} times before the page got a turn, and was about to run again, for ${moved.join(" and ") || "what it reads"}. It is not run again in this turn, and runs once more in the next with what its inputs are then.`;
  const e = new Error(`EFFECT_LOOP [C-3c] ${place}: ${said} An apply must not change what its effect reads, itself or through what it calls — a handler prop, another module's action, a setter JavaScript made, an event it dispatches, a callback a microtask delivers: derive the value with an equation, or write it from the event that changes the input (02 C-3).`);
  return Object.assign(e, { code: "EFFECT_LOOP", effect: at?.[0] });
}

/** One effect's breaker: called before each apply with the inputs it would run for (`vals`) and those of the run
 *  before (`last`), it answers whether the run is *not* made. `again` makes the run owed in the next turn (the effect's
 *  own: with its last inputs, where its region still lives); `report` is where the runtime says an error. */
export function breaker(limit: number, at: EffectPlace | undefined, apply: unknown, same: (a: unknown, b: unknown) => boolean, again: () => void, report: (e: Error) => void, values: boolean): (vals: unknown[], last: unknown[] | null) => boolean {
  let seen = -1, runs = 0, retried = -1, stopped = false;
  const retry = () => { if (stopped) return; retried = seen = turn; runs = 1; arm(); again(); };
  return (vals, last) => {
    if (stopped) return true;
    if (seen !== turn) { seen = turn; runs = 0; arm(); }
    if (++runs <= limit) return false;
    if (runs === limit + 1) { stopped = retried === turn; if (!stopped) owed.push(retry); report(loopError(limit, at, apply, vals, last, same, stopped, values)); }
    return true;
  };
}
/** `createApp({ effectLoopLimit })`: a number of runs, 1 or more (`Infinity`: no limit); nothing given is the default. */
export function loopLimit(given: unknown): number {
  if (given === undefined) return EFFECT_LOOP_LIMIT;
  if (typeof given !== "number" || !(given >= 1)) throw new Error(`createApp({ effectLoopLimit }) is how many times one effect's apply may run in one turn of the page, a number of 1 or more (Infinity: no limit; ${EFFECT_LOOP_LIMIT} where it is not given), not ${brief(given)} (02 C-3c)`);
  return given;
}
