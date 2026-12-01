// 09 MO-15a (2026-12-01, the honest-words round): a development build checks a declaration's word the first time it
// matters. A `.d.rx` word a person writes (or an `extend` row, or `import pure`) is a claim both checkers believe:
// `handler` and `listener(…)` say a callback runs later, `instantiates` that a call makes something where the component
// is made, once, `pure` that a call changes nothing and answers the same for the same arguments. A false one is accepted
// and does harm at run time — a loop (EFFECT_LOOP since 02 C-3c), a value frozen where the component was made, io in an
// equation. The compiler wraps each JS import whose row says one of these words (`__rt.word(f, name, row, words)`);
// in Solid's production build that answers `f` itself, so nothing is checked and nothing is paid per call. In a
// development build it answers a wrapper, made once a function and words, which watches each call for what would show
// the word false, and says so once a word and a row on the page's `error` event (`reportError`), as an Error whose code
// is FALSE_WORD, naming the word, the row and the write that fixes it. The program goes on as the production build would.
//
// What is watched, and what is not (decided; 09 MO-15a has why):
//  - `handler` / `listener(…)` on a parameter, or on a field of a record parameter: the callback given there is called
//    before the fn returns, where the call was made in an effect's apply or where a component is made — the two places
//    the word lets a write through that the checkers would otherwise refuse. In a handler or an action the same call
//    harms nothing (a write there is a handler's anyway) and is not told.
//  - `instantiates`: the call is made while a computation tracks (it is made again each time that computation is); or
//    it is given something live — a store, an instance of a class, or a list or a record that holds one (not a function:
//    a callback given to a hook, or a record of callbacks, is no reading) — and answers a value or plain data only (a
//    primitive, or a non-empty list or record of primitives: a reading of what it was given, frozen where the component
//    was made — review 7's b09, Formisch's `getInput(form)`). Not told: `undefined` or an empty list (a hook that
//    registers, or a list that fills later); an object handed out again (a router's hooks answer the router's one
//    store, and the word is true of them: they need the owner); a value answered from nothing live (an id made once
//    for the component, a context's settings).
// A drafted row's words are rx-declare's, proven by the code (MO-8v): of it, only `import pure` is watched (the compiler
// passes no other word).
//  - `pure` (the row's, or `import pure`'s): the first three calls of each fn are made twice and their answers compared
//    (not a call that answered a promise: a second request is not made; not a primitive's, a row that also instantiates:
//    a second one would be made), up to a bound (a function, a promise, an instance's own fields as a record's, a Date by its time); a change to what
//    the fn was lent is the lend guard's error (09 MO-10i), which names the word when the row says it.

/** What the runtime that uses this gives it. */
export type WordHost = { dev: boolean; owned: () => boolean; tracking: () => boolean; said: (e: Error) => void; /** a Solid store (its proxy) */ store: (v: unknown) => boolean; /** Solid's untrack: what the check reads, and its second call, subscribe nothing */ untrack: <T>(f: () => T) => T };

/** How many effect applies are running (rt-web.ts and rt.ts count them around `apply`). */
export const applying = { n: 0 };
/** Each wrapper's words, for the lend guard's message (`pureOf`). */
const wordsOf = new WeakMap<object, { name: string; row: string; pure: string | null }>();
const made = new WeakMap<object, Map<string, unknown>>();
/** The words and rows already told (`<word> <row> <place>`): each once a page. */
const told = new Set<string>();
/** Each callback's open call: set while the fn it was given to runs. */
const open = new WeakMap<object, { at: string; fn: string; place: string; row: string; word: string }>();
const cbWraps = new WeakMap<object, unknown>();
const PURE_TWICE = 3;

/** The lend guard's note, where the callee's row says `pure` (09 MO-10i, MO-15a). */
export function pureOf(f: unknown): string {
  const w = typeof f === "function" ? wordsOf.get(f) : undefined;
  if (!w?.pure) return "";
  return ` — and ${w.pure === "import" ? `\`import pure\` says ${w.name} is pure` : `${w.name}'s row says \`pure\` (${w.row})`}, which is false: a pure fn changes nothing it is given. Take the word off (FALSE_WORD, MO-15a)`;
}

function tell(host: WordHost, key: string, msg: string): void {
  if (told.has(key)) return;
  told.add(key);
  const e = new Error(`FALSE_WORD [MO-15a] ${msg}`) as Error & { code?: string };
  e.code = "FALSE_WORD";
  host.said(e);
}

const short = (x: unknown): string => {
  if (typeof x === "function") return "a function";
  if (x !== null && typeof x === "object") return Array.isArray(x) ? "a list" : "a record";
  try { const s = JSON.stringify(x) ?? String(x); return s.length > 40 ? `${s.slice(0, 37)}…` : s; } catch { return String(x); }
};

/** Whether two answers of the same call are the same, up to a bound (`n` entries in all): a function, a promise or a
 *  thenable is the same as another; a Date by its time; a list, a Map, a Set by their entries; any other object by its
 *  own enumerable fields and its prototype. Past the bound, the same. */
function same(a: unknown, b: unknown, budget: { n: number }, depth: number): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a === "function" && typeof b === "function") return true;
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return false;
  if (--budget.n <= 0 || depth > 8) return true;
  if (typeof (a as { then?: unknown }).then === "function" && typeof (b as { then?: unknown }).then === "function") return true;
  if (Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
  if (a instanceof Date) return a.getTime() === (b as Date).getTime();
  if (Array.isArray(a)) { const y = b as unknown[]; return a.length === y.length && a.every((x, i) => same(x, y[i], budget, depth + 1)); }
  if (a instanceof Map) { const y = b as Map<unknown, unknown>; if (a.size !== y.size) return false; for (const [k, v] of a) if (!y.has(k) || !same(v, y.get(k), budget, depth + 1)) return false; return true; }
  if (a instanceof Set) { const y = b as Set<unknown>; return a.size === y.size && [...a].every(x => y.has(x)); }
  const ka = Object.keys(a), kb = Object.keys(b as object);
  return ka.length === kb.length && ka.every(k => Object.prototype.hasOwnProperty.call(b, k) && same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], budget, depth + 1));
}

/** Data and nothing else, up to a bound: a primitive, or a list or a plain record (no store, no accessor) of such. */
function plain(host: WordHost, v: unknown, budget: { n: number }, depth = 0): boolean {
  if (v === null || (typeof v !== "object" && typeof v !== "function")) return true;
  if (typeof v === "function" || host.store(v) || --budget.n <= 0 || depth > 8) return false;
  if (Array.isArray(v)) return v.every(x => plain(host, x, budget, depth + 1));
  const proto = Object.getPrototypeOf(v); if (proto !== Object.prototype && proto !== null) return false;
  for (const k of Object.keys(v)) { const d = Object.getOwnPropertyDescriptor(v, k); if (!d || !("value" in d) || !plain(host, d.value, budget, depth + 1)) return false; }
  return true;
}
/** Something a reading of which can change: a store, an instance of a class, or a list or a plain record that holds one,
 *  up to a bound. Not a function (a callback given to a hook is no reading of anything), not data. */
function live(host: WordHost, v: unknown, budget: { n: number }, depth = 0): boolean {
  if (v === null || typeof v !== "object" || --budget.n <= 0 || depth > 8) return false;
  if (host.store(v)) return true;
  if (Array.isArray(v)) return v.some(x => live(host, x, budget, depth + 1));
  const proto = Object.getPrototypeOf(v); if (proto !== Object.prototype && proto !== null) return true;
  for (const k of Object.keys(v)) { const d = Object.getOwnPropertyDescriptor(v, k); if (d && "value" in d && live(host, d.value, budget, depth + 1)) return true; }
  return false;
}
type Words = { pure: string | null; inst: boolean; later: [string, number, string | null][] };
/** `words`, as the compiler writes it: space-separated — `pure`, `import-pure`, `instantiates`, `handler:<i>`,
 *  `handler:<i>.<field>`, `listener:<i>`, `listener:<i>.<field>` (`<field>` `[…]`: every field the record does not
 *  name, less those after `!`). */
function parse(words: string): Words {
  const w: Words = { pure: null, inst: false, later: [] };
  for (const t of words.split(" ")) {
    if (t === "pure") w.pure = "row";
    else if (t === "import-pure") w.pure ??= "import";
    else if (t === "instantiates") w.inst = true;
    else { const m = /^(handler|listener):(\d+)(?:\.(.+))?$/.exec(t); if (m) w.later.push([m[1], +m[2], m[3] ?? null]); }
  }
  return w;
}

/** The callback given at a `handler`/`listener` place, watched for a call while the fn it was given to is open. */
function watched(host: WordHost, cb: unknown): unknown {
  if (typeof cb !== "function") return cb;
  const had = cbWraps.get(cb); if (had) return had;
  const g = new Proxy(cb as (...xs: unknown[]) => unknown, { apply(target, self: unknown, a: unknown[]): unknown {
    const o = open.get(cb);
    if (o) tell(host, `${o.word} ${o.row} ${o.place}`, `${o.word === "handler" ? "`handler`" : "`listener(…)`"} on ${o.place} is false: ${o.fn}(…) called it before it returned, ${o.at} — the word says it is called later (a timer, an event), and it lets the callback write where that is refused. The row: ${o.row}. Write the row without the word before ${o.place} (the checker then reads the callback as part of the call and says what to write instead)`);
    return Reflect.apply(target, self, a);
  } });
  cbWraps.set(cb, g); cbWraps.set(g, g);
  return g;
}

/** `__rt.word(f, name, row, words)`: `f` in production; in development the wrapper that checks its words. `row`: where
 *  the row is, as the declaration is named (10 SV-5a) — `h.d.rx` or `pkg/index.d.rx` — with the fn's name. */
export function word<T>(host: WordHost, f: T, name: string, row: string, words: string): T {
  if (!host.dev || typeof f !== "function") return f;
  // (a class is constructed with `new`: its row is SV-7a's, and not checked here)
  if (/^class\b/.test(Function.prototype.toString.call(f))) return f;
  let byWords = made.get(f as object); if (!byWords) { byWords = new Map(); made.set(f as object, byWords); }
  const had = byWords.get(words); if (had) return had as T;
  const w = parse(words), where = `the row of ${name} in ${row}`;
  let calls = 0;
  // (a Proxy with an `apply` trap, not a function of its own: what the import is besides a function — `marked.parse`,
  // `Decimal.set`, `DOMPurify.sanitize`, a class's statics, `new` — is the import's, as it was; found on r11's f03, f08)
  const g = new Proxy(f as unknown as (...xs: unknown[]) => unknown, { apply(target, self: unknown, args: unknown[]): unknown {
    const at = applying.n > 0 ? "in an effect's apply" : host.owned() ? "where the component is made" : null;
    if (w.inst && host.tracking()) tell(host, `instantiates ${where} tracked`, `\`instantiates\` on ${name} is false here: ${name}(…) is called while a computation tracks, so it is called again each time that computation is — the word says it is called once, where the component is made. ${where[0].toUpperCase()}${where.slice(1)}. Write it without \`instantiates\` (\`import pure { ${name} }\`, or a \`pure\` row, if it only reads)`);
    const keys: object[] = [];
    if (at && w.later.length) {
      for (const [kind, i, field] of w.later) {
        const a = args[i];
        if (field === null) { if (typeof a === "function") { args[i] = watched(host, a); keys.push(a); open.set(a, { at, fn: name, place: `its parameter ${i + 1}`, row: where, word: kind }); } continue; }
        if (a === null || typeof a !== "object" || Array.isArray(a)) continue;
        const every = field.startsWith("[…]"), not = every ? field.split("!").slice(1) : [];
        const names = every ? Object.keys(a).filter(k => !not.includes(k)) : [field];
        let copy: Record<string, unknown> | undefined;
        for (const k of names) {
          const cb = (a as Record<string, unknown>)[k]; if (typeof cb !== "function") continue;
          copy ??= Object.getPrototypeOf(a) === Object.prototype ? { ...(a as Record<string, unknown>) } : undefined;
          if (!copy) break;
          copy[k] = watched(host, cb); keys.push(cb); open.set(cb, { at, fn: name, place: `${k} (a field of its parameter ${i + 1})`, row: where, word: kind });
        }
        if (copy) args[i] = copy;
      }
    }
    let r: unknown;
    try { r = Reflect.apply(target, self, args); }
    finally { for (const k of keys) open.delete(k); }
    if (w.inst && r !== undefined && r !== null && host.untrack(() => (typeof r !== "object" || Object.keys(r).length > 0) && args.some(a => live(host, a, { n: 200 })) && plain(host, r, { n: 2000 }))) tell(host, `instantiates ${where} value`, `\`instantiates\` on ${name} is false: ${name}(…) was given something live and answered ${typeof r === "object" ? `${short(r)} of plain data` : `${short(r)}, a value`} — a reading of what it was given, frozen where the component was made, so it will not follow. ${where[0].toUpperCase()}${where.slice(1)}. Write it without \`instantiates\`: \`import pure { ${name} }\` if it only reads (its answer then follows what it reads), or a row whose result is \`ref\``);
    // (a promise is not compared, and a second call would be a second request: not made)
    // (nor a primitive's — a `pure` row that instantiates, a `ref` result: a second call makes a second one, with its own
    // cleanup — compiler/test/confined.mjs's createWatcher)
    if (w.pure && !w.inst && calls < PURE_TWICE && !(r !== null && typeof r === "object" && typeof (r as { then?: unknown }).then === "function")) {
      calls++;
      // (untracked: an equation that calls it is not made to read what the answers hold — primitives-state's
      // `createStaticStore`, a `pure` claimed in an extend row, was computed again from its own store's fields)
      const differs = host.untrack(() => { const again = Reflect.apply(target, self, args); return same(r, again, { n: 2000 }, 0) ? undefined : { again }; });
      const again = differs?.again;
      if (differs) tell(host, `pure ${where}`, `${w.pure === "import" ? `\`import pure\` says ${name} is pure` : `\`pure\` on ${name}`}, which is false: called twice with the same arguments it answered ${short(r)}, then ${short(again)} — a pure call is computed again whenever the checker likes, and answers the same. ${w.pure === "import" ? `Take ${name} out of \`import pure { … }\`` : `${where[0].toUpperCase()}${where.slice(1)}: write it without \`pure\``} — its call is then io, made in a handler or an action, or through \`peek(…)\``);
    }
    return r;
  } });
  wordsOf.set(g, { name, row: where, pure: w.pure });
  byWords.set(words, g);
  return g as T;
}
