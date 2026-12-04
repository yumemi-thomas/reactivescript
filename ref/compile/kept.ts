// 09 MO-10i (2026-12-02, re-check 12's N12-2): a JS fn lent a copy of the program's state may keep it and change it after
// it returned — a history it holds, a list it appends to on its next call or in a timer. The change lands in the copy, and
// is lost; Solid's development build said so (STORE_WRITE_OUTSIDE_SETTER) where the store itself was handed over. In a
// development build each copy lent is remembered weakly (it is not kept alive: a WeakRef, and its text as it was when the
// call returned — no reference to anything it holds), the last KEPT of them, and read again after each of the page's
// events (once its handlers have run): a copy that changed is told, naming the fn it was lent to. Nothing is held that a
// part of the page made, and no timer runs: the listeners are on the window only while a copy is remembered.

const KEPT = 32, TEXT = 20000;
type Entry = { ref: WeakRef<object>; was: string; to: string; i: number; kind: string };
const entries: Entry[] = [];
let listening = false, queued = false;
const EVENTS = ["click", "input", "change", "keydown", "submit", "pointerup"];
const text = (v: object): string | undefined => { try { const s = JSON.stringify(v); return s !== undefined && s.length <= TEXT ? s : undefined; } catch { return undefined; } };
const ordinal = (i: number): string => ["1st", "2nd", "3rd"][i] ?? `${i + 1}th`;

function check(say: (msg: string) => void): void {
  queued = false;
  for (let j = entries.length - 1; j >= 0; j--) {
    const e = entries[j], v = e.ref.deref();
    if (v === undefined) { entries.splice(j, 1); continue; }
    const now = text(v);
    if (now === undefined || now === e.was) continue;
    entries.splice(j, 1);
    const len = Array.isArray(v) ? ` (its length is ${v.length} now)` : "";
    say(`${e.to}(…) kept what it was given — its ${ordinal(e.i)} argument, a copy of ${e.kind === "d" ? "a draft" : "the program's state"} — and it was changed after the call returned${len}: the change is in the copy, and is lost (Solid's development build says STORE_WRITE_OUTSIDE_SETTER of the store itself). A JS fn that keeps what it is given and changes it later is given a value of its own and its change written back where it happens (\`let v = [...xs]; ${e.to}(v); xs := v\`), or the list stays the program's and is passed to each call (MO-10i)`);
  }
  if (!entries.length && listening) { for (const t of EVENTS) removeEventListener(t, after); listening = false; }
}
let sayer: (msg: string) => void = m => console.error(m);
function after(): void { if (!queued) { queued = true; queueMicrotask(() => check(sayer)); } }

/** A copy lent and unchanged by the call: remembered, to be read again after the page's next events. */
export function keep(v: unknown, to: string, i: number, kind: string, say?: (msg: string) => void): void {
  if (v === null || typeof v !== "object") return;
  const was = text(v); if (was === undefined) return;
  if (say) sayer = say;
  entries.push({ ref: new WeakRef(v), was, to, i, kind });
  if (entries.length > KEPT) entries.shift();
  if (!listening && typeof addEventListener === "function") { for (const t of EVENTS) addEventListener(t, after); listening = true; }
}
