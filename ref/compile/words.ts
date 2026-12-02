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
export type WordHost = { dev: boolean; owned: () => boolean; tracking: () => boolean; said: (e: Error) => void; /** a Solid store (its proxy) */ store: (v: unknown) => boolean; /** Solid's untrack: what the check reads, and its second call, subscribe nothing */ untrack: <T>(f: () => T) => T;
  /** MO-15d: the computation that tracks now (Solid's getObserver), the owner a memo is made under (getOwner), whether
   *  either has been disposed, and a root of its own for a call asked again (what it makes is disposed at once) */
  observer: () => unknown; owner: () => unknown; disposed: (o: unknown) => boolean; root: <T>(f: () => T) => T;
  /** Solid's onCleanup, under the computation that runs now: what the audit holds for it is let go when it is computed
   *  again or disposed, not at the next pass (a part unmounted between passes was kept, with all it made, until one ran) */
  cleanup: (f: () => void) => void };

/** How many effect applies are running (rt-web.ts and rt.ts count them around `apply`). */
export const applying = { n: 0 };
/** Each wrapper's words, for the lend guard's message (`pureOf`). */
const wordsOf = new WeakMap<object, { name: string; row: string; pure: string | null; reads?: string | null }>();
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
  // (MO-15f: `reads` says the call writes nothing — of what it is lent too)
  if (w?.reads && !w.pure) return ` — and ${w.reads === "import" ? `\`import reads\` says ${w.name} writes nothing` : `${w.name}'s row says \`reads\` (${w.row})`}, which is false: a call that only reads changes nothing it is given. Take the word off (FALSE_WORD, MO-15f)`;
  if (!w?.pure) return "";
  return ` — and ${w.pure === "import" ? `\`import pure\` says ${w.name} is pure` : `${w.name}'s row says \`pure\` (${w.row})`}, which is false: a pure fn changes nothing it is given. Take the word off (FALSE_WORD, MO-15a)`;
}

function tell(host: WordHost, key: string, msg: string, tag = "MO-15a"): void {
  if (told.has(key)) return;
  told.add(key);
  const e = new Error(`FALSE_WORD [${tag}] ${msg}`) as Error & { code?: string };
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
  // (re-check 14's F5: a field an instance's own method changed while a computation read it is its cache — Fuse's
  // `search()` keeps its last query — and is no evidence: not compared)
  const memo = readMade.get(targetOf.get(a as object) ?? a as object) ?? readMade.get(targetOf.get(b as object) ?? b as object);
  return ka.length === kb.length && ka.every(k => Object.prototype.hasOwnProperty.call(b, k) && (memo?.has(k) || same((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], budget, depth + 1)));
}
/** By instance (the target of a \`claimed\` Proxy): the fields its methods changed while a computation was reading. */
const readMade = new WeakMap<object, Set<string>>();
/** A \`claimed\` Proxy's target. */
const targetOf = new WeakMap<object, object>();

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
type Words = { pure: string | null; reads: string | null; inst: boolean; later: [string, number, string | null][]; drafts: number[]; refs: number[] };
/** `words`, as the compiler writes it: space-separated — `pure`, `import-pure`, `instantiates`, `handler:<i>`,
 *  `handler:<i>.<field>`, `listener:<i>`, `listener:<i>.<field>` (`<field>` `[…]`: every field the record does not
 *  name, less those after `!`). */
function parse(words: string): Words {
  const w: Words = { pure: null, reads: null, inst: false, later: [], drafts: [], refs: [] };
  for (const t of words.split(" ")) {
    if (t === "pure") w.pure = "row";
    else if (t === "import-pure") w.pure ??= "import";
    // MO-15f: `reads` — checked for what it writes (what it is lent refuses to change, naming the word), never called twice
    // nor asked again: what it reads may change, and the checkers accept it only where it is asked once
    else if (t === "reads") w.reads = "row";
    else if (t === "import-reads") w.reads ??= "import";
    else if (t === "instantiates") w.inst = true;
    else if (/^draft:\d+$/.test(t)) w.drafts.push(+t.slice(6));
    else if (/^ref:\d+$/.test(t)) w.refs.push(+t.slice(4));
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

const ordinalOf = (i: number): string => ["1st", "2nd", "3rd"][i] ?? `${i + 1}th`;
/** N12-5: the draft a \`draft\` parameter is given, which tells a change made to it once the call has returned. */
function draftAfter(host: WordHost, d: object, st: { closed: boolean }, name: string, i: number, where: string): object {
  const late = () => { if (st.closed) tell(host, `draft ${where} ${i}`, `\`draft\` on ${name}'s ${ordinalOf(i)} parameter is false: ${name}(…) kept the draft it was given and changed it after it returned (a timer, a callback, a later call) — a draft is changed only while its call runs, in the write's updater, and a change after that is lost (Solid's STORE_WRITE_OUTSIDE_SETTER). ${where[0].toUpperCase()}${where.slice(1)}. Write the row without \`draft\`, and give it a value of its own to change (\`let v = [...xs]; ${name}(v); xs := v\`)`, "MO-10i"); };
  return new Proxy(d, {
    set(t, k, v) { late(); return Reflect.set(t, k, v); },
    deleteProperty(t, k) { late(); return Reflect.deleteProperty(t, k); },
    defineProperty(t, k, a) { late(); return Reflect.defineProperty(t, k, a); },
  });
}
/** N12-4: a \`ref\` parameter of a \`pure\` claim: what the accessor reads is the program's state, and a change to it in
 *  place (\`list().sort(…)\`) is the claim's falsehood, told. */
function readOnlyRef(host: WordHost, acc: () => unknown, name: string, i: number, where: string, pure: string): () => unknown {
  const guarded = new WeakMap<object, object>();
  const changed = () => tell(host, `ref ${where} ${i}`, `${pure === "import" ? `\`import pure\` says ${name} is pure` : `\`pure\` on ${name}`}, which is false: it changed in place what its ${ordinalOf(i)} parameter reads (\`ref\`) — the program's state, which changes only by a write, \`:=\`; Solid drops the change (STORE_WRITE_OUTSIDE_SETTER), and what it answers is not what it shows. ${pure === "import" ? `Take ${name} out of \`import pure { … }\`` : `${where[0].toUpperCase()}${where.slice(1)}: write it without \`pure\``}, or have it change a copy (\`[...list()].sort(…)\` in its JavaScript)`);
  const guard = (v: unknown): unknown => {
    if (v === null || typeof v !== "object") return v;
    let g = guarded.get(v); if (g) return g;
    g = new Proxy(v, { set(t, k, x) { changed(); return Reflect.set(t, k, x); }, deleteProperty(t, k) { changed(); return Reflect.deleteProperty(t, k); } });
    guarded.set(v, g); return g;
  };
  return new Proxy(acc, { apply: (t, self, a) => guard(Reflect.apply(t, self, a)) });
}
/** `__rt.word(f, name, row, words)`: `f` in production; in development the wrapper that checks its words. `row`: where
 *  the row is, as the declaration is named (10 SV-5a) — `h.d.rx` or `pkg/index.d.rx` — with the fn's name. */
export function word<T>(host: WordHost, f: T, name: string, row: string, words: string): T {
  if (!host.dev) return f;
  // re-check 14's F2: an `import pure` of a plain object of methods (`export const fmt = { setLocale, money }`) — its
  // methods are the claim's, kept and asked again as a claimed instance's are (\`claimed\`)
  if (typeof f !== "function") {
    if (f === null || typeof f !== "object" || Array.isArray(f) || thenable(f)) return f;
    const w0 = parse(words); if (!w0.pure || w0.inst) return f;
    let byW = made.get(f as object); if (!byW) { byW = new Map(); made.set(f as object, byW); }
    const had0 = byW.get(words); if (had0) return had0 as T;
    const p0 = claimed(host, { name, row, where: `the row of ${name} in ${row}`, pure: w0.pure }, f as object);
    byW.set(words, p0); return p0 as T;
  }
  let byWords = made.get(f as object); if (!byWords) { byWords = new Map(); made.set(f as object, byWords); }
  const had = byWords.get(words); if (had) return had as T;
  const w = parse(words), where = `the row of ${name} in ${row}`;
  const claim: Claim | null = w.pure && !w.inst ? { name, row, where, pure: w.pure } : null;
  // (a class is constructed with `new`: its row is SV-7a's, and only a claim that it is pure is checked, by MO-15d's
  // audit — what reads what each `new` made is asked again later)
  if (/^class\b/.test(Function.prototype.toString.call(f))) {
    if (!claim) return f;
    const c = new Proxy(f as unknown as new (...xs: unknown[]) => object, { construct(target, args: unknown[], nt: unknown): object { const r = Reflect.construct(target, args, nt as new (...xs: unknown[]) => object); return nt === c ? claimed(host, claim, r) : r; } });
    byWords.set(words, c);
    return c as unknown as T;
  }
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
    // re-check 12's N12-5: a \`draft\` parameter is given a draft that is the call's while it runs, and changed after it
    // returns, it is told; N12-4: a \`ref\` parameter of a \`pure\` claim reads the program's state, which it cannot change
    const closing: { closed: boolean }[] = [];
    for (const i of w.drafts) { const a = args[i]; if (a !== null && typeof a === "object") { const st = { closed: false }; closing.push(st); args[i] = draftAfter(host, a, st, name, i, where); } }
    if (w.pure) for (const i of w.refs) if (typeof args[i] === "function") args[i] = readOnlyRef(host, args[i] as () => unknown, name, i, where, w.pure);
    let r: unknown;
    try { r = Reflect.apply(target, self, args); }
    finally { for (const k of keys) open.delete(k); for (const c of closing) c.closed = true; }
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
    // re-check 14's F5: an instance of a class a claimed fn answers is held as a claimed constructor's is (\`claimed\`),
    // so what its methods change while a computation reads is known as its cache
    if (claim && ownInstance(r)) r = claimed(host, claim, r as object);
    // MO-15d: what rests on the claim is asked again later (not an answer that is a promise: a loader's)
    if (claim && !thenable(r)) rests(host, claim, g, target, self, args, r);
    return r;
  }, construct(target, args: unknown[], nt: unknown): object {
    // (a constructor that is a function — decimal.js's Decimal — made with `new`)
    const r = Reflect.construct(target, args, nt as new (...xs: unknown[]) => object);
    return claim && nt === g ? claimed(host, claim, r) : r;
  }, ...(claim ? { get(target: object, k: string | symbol, recv: unknown): unknown {
    // (a method of the claimed import called in an equation — `marked.parse(…)`, `i18next.t(…)` — is the claim's too:
    // the equation rests on it. Re-check 13's N13-6 (2026-12-02): and one called in a view or an effect's inputs is a
    // claimed call, kept and asked again as a claimed fn's is — the method is handed out behind an `apply` trap (one for
    // each method, the same on every read; `new`, its statics and its fields are the method's own), and called on the
    // import, as it was)
    const v = Reflect.get(target, k, recv);
    if (typeof v !== "function" || typeof k === "symbol" || k === "constructor" || k === "prototype") return v;
    if (current && !reasking.n && !current.claims.includes(claim)) current.claims.push(claim);
    let byKey = methodsOf.get(target); if (!byKey) { byKey = new Map(); methodsOf.set(target, byKey); }
    const had = byKey.get(k); if (had && had[0] === v) return had[1];
    const label = `${name}.${String(k)}`;
    const m: unknown = new Proxy(v as (...xs: unknown[]) => unknown, { apply(t, self: unknown, a: unknown[]): unknown {
      const on = self === recv ? target : self;
      const out = Reflect.apply(t, on, a);
      if (!thenable(out)) rests(host, claim as Claim, m, t, on, a, out, label);
      return out;
    } });
    byKey.set(k, [v, m]);
    return m;
  } } : {}) });
  wordsOf.set(g, { name, row: where, pure: w.pure, reads: w.reads });
  byWords.set(words, g);
  return g as T;
}

// 09 MO-15d (2026-12-01): the re-ask audit. The check above makes a `pure` fn's first calls twice, at once: it sees
// chance and a clock, never an answer that changes later for the same arguments — configuration another export writes
// (date-fns' `setDefaultOptions`, `marked.use`, `Decimal.set`, `dayjs.locale`, culori's `useMode`, i18next's
// `changeLanguage`), or an instance a claimed call made, or was given, that a method changed (a chess board after
// `move()`). Nothing a computation reads changed, so nothing asks again, and the page shows the old answer with no
// sound. In a development build, what rests on a claimed `pure` call is asked again, untracked, after the page has had
// a turn, and compared with what it holds; where they differ, FALSE_WORD is said once, as above. It proves nothing: a
// claim that is false and never goes stale while the page is watched is not told.
//
// What rests on a claim, and what is asked again (decided; 09 MO-15d has why):
//  - an equation (`__rt.memo`) whose last computation called a claimed fn, read a method of a claimed import
//    (`marked.parse`), or read a field or called a method of an instance a claimed constructor made (`claimed`): the
//    whole equation, its fn called again with the value it holds as its previous one, compared with what it
//    answered then (a copy of the plain data it answered, made then, bounded; an instance by itself, as it is now — an
//    instance changed in place is what went stale). Not an equation that reads its own previous value (`pre`): asked
//    again it would answer its next one. Not one that answers a promise, nor one that is pending.
//  - a claimed call made in a computation that is not an equation (a view's, an effect's inputs) — a claimed fn's, or a
//    method's of a claimed instance: the call itself, with
//    the arguments it was given (what a JS fn is given of the state is a copy, MO-10i), the last one each computation
//    made of each fn, compared as above.
//  - (re-check 14) an `import pure` of a plain object of methods, and an instance of a library's class a claimed fn
//    answers, are held as a claimed constructor's instance is (`claimed`); a field a method changes while a computation
//    reads is the instance's cache, not compared (`readMade`).
// Not a call whose row also says `instantiates` (a second one would be made), not one that answered a promise (a
// loader's: a second request), not a drafted row's words (MO-8v: proven; only `import pure` over it is a claim), not a
// server row (none is wrapped). Asking again runs under a root of its own, disposed at once, and untracked: it writes
// nothing (an equation cannot), subscribes nothing, and runs no effect's apply (no EFFECT_LOOP); a lent argument the
// fn changes throws the lend guard's error, which the audit drops (the first call said it).
// When: a pass is made after the page has had a turn following an event a person makes (a click, a key, an input) —
// what a handler changes behind the state shows there — and once a second while anything rests on a claim (a timer's
// change), never more than once every 200 ms. Each pass asks each live equation and call once. Production: none of it
// (`word` answers `f`, and the memo is Solid's own).

type Claim = { name: string; row: string; where: string; pure: "row" | "import" };
/** An equation whose last computation rested on a claim. */
type Eq = { k: "eq"; name: string | null; fn: (prev: unknown) => unknown; acc?: () => unknown; owner: unknown; claims: Claim[]; snap?: unknown; off?: boolean };
/** A claimed call made in a computation that is not an equation. */
type Call = { k: "call"; obs: object; target: unknown; self: unknown; args: unknown[]; claim: Claim; snap: unknown; label?: string };

/** While an audit asks again: what it calls is not noted, and `pre` of the equation's own previous value refuses. */
export const reasking = { n: 0 };
/** `pre` asked again: the equation is not audited (`__rt.preOr`). */
export const PRE_ASKED = Symbol("MO-15d: pre asked again");
let current: Eq | null = null;
const watching = new Set<Eq | Call>();
/** The methods of a claimed import, as handed out (MO-15d): each property's function, and the one given for it. */
const methodsOf = new WeakMap<object, Map<string | symbol, [unknown, unknown]>>();
const callsOf = new WeakMap<object, Map<unknown, Call>>();
let timer: ReturnType<typeof setTimeout> | null = null, ticker: ReturnType<typeof setInterval> | null = null, lastPass = 0, listening = false, hostOf: WordHost | null = null;
/** How many passes, equations and calls asked again (for a measurement of the cost). */
export const auditCounts = { passes: 0, eqs: 0, calls: 0 };

const thenable = (r: unknown): boolean => r !== null && (typeof r === "object" || typeof r === "function") && typeof (r as { then?: unknown }).then === "function";
/** What an answer held then: a primitive, a function, an instance (a class's, a Map, a Date), a store as itself; a list
 *  or a plain record copied, up to a bound (past it, itself). */
function kept(host: WordHost, v: unknown, budget: { n: number }, depth = 0): unknown {
  if (v === null || typeof v !== "object" || host.store(v) || --budget.n <= 0 || depth > 8) return v;
  if (Array.isArray(v)) return v.map(x => kept(host, x, budget, depth + 1));
  const proto = Object.getPrototypeOf(v); if (proto !== Object.prototype && proto !== null) return v;
  const o: Record<string, unknown> = Object.create(proto);
  for (const k of Object.keys(v)) { const d = Object.getOwnPropertyDescriptor(v, k); o[k] = d && "value" in d ? kept(host, d.value, budget, depth + 1) : (v as Record<string, unknown>)[k]; }
  return o;
}

/** A claimed call was made: the equation computing now rests on it, or the computation that tracks keeps it. */
function rests(host: WordHost, claim: Claim, g: unknown, target: unknown, self: unknown, args: unknown[], r: unknown, label?: string): void {
  if (reasking.n) return;
  if (current) { if (!current.claims.includes(claim)) current.claims.push(claim); return; }
  if (!host.tracking()) return;
  const obs = host.observer(); if (obs === null || typeof obs !== "object") return;
  let by = callsOf.get(obs); if (!by) { by = new Map(); callsOf.set(obs, by); }
  const was = by.get(g); if (was) forget(was);
  const c: Call = { k: "call", obs, target, self, args: [...args], claim, snap: host.untrack(() => kept(host, r, { n: 2000 })), ...(label ? { label } : {}) };
  by.set(g, c); watching.add(c); started(host);
  // (the computation that tracks is the owner a cleanup goes on: let go when it runs again or is disposed)
  if (host.owner() === obs) host.cleanup(() => { if (by.get(g) === c) by.delete(g); forget(c); });
}

/** What a claimed constructor made (`new C(…)` of a class whose row says \`pure\`, or that \`import pure\` names), as the
 *  program holds it in a development build: the instance behind a Proxy whose reads say who reads it. A field read, or a
 *  method called, in an equation makes the equation rest on the claim; a method called in another computation (a view's)
 *  is kept as a claimed call is, with the instance as its \`this\`. Its methods run on the instance itself (a private
 *  field \`#x\` is the instance's), the same function on every read. Not the \`new\` itself: an instance made and changed by
 *  its own methods, which nothing reads (TanStack Pacer's \`Debouncer\`, r9's d07, a handler's to call), is no stale answer. */
function claimed(host: WordHost, claim: Claim, r: object): object {
  if (r === null || (typeof r !== "object" && typeof r !== "function")) return r;
  if (targetOf.has(r)) return r;
  const was = proxyOf.get(r); if (was) return was;
  const methods = new Map<string | symbol, [unknown, unknown]>();
  const p: object = new Proxy(r, { get(t: object, k: string | symbol): unknown {
    const v = Reflect.get(t, k, t);
    if (typeof k === "symbol" || k === "constructor") return v;
    // (a frozen field is handed out as it is: a Proxy may not answer another value for it)
    const d = Object.getOwnPropertyDescriptor(t, k); if (d && !d.configurable && "value" in d && !d.writable) return v;
    if (typeof v !== "function") { if (current && !reasking.n && !current.claims.includes(claim)) current.claims.push(claim); return v; }
    const had = methods.get(k); if (had && had[0] === v) return had[1];
    const m = function (this: unknown, ...a: unknown[]): unknown {
      const self = this === p ? t : this;
      const before = self === t && !reasking.n && (current || host.tracking()) ? fieldsOf(t) : null;
      const out = Reflect.apply(v as (...xs: unknown[]) => unknown, self, a);
      if (before) readChanged(t, before);
      if (!thenable(out)) rests(host, claim, m, v, self, a, out, `${claim.name}.${k}`);
      return out;
    };
    methods.set(k, [v, m]);
    return m;
  }, set(t: object, k: string | symbol, v: unknown): boolean { return Reflect.set(t, k, v, t); } });
  targetOf.set(p, r); proxyOf.set(r, p);
  return p;
}
const proxyOf = new WeakMap<object, object>();
/** An instance of a class of a library's own — not a built-in's (a Map, a Date: their methods need the object itself as
 *  their receiver), not a plain record, a list or a promise. */
function ownInstance(r: unknown): boolean {
  if (r === null || typeof r !== "object" || Array.isArray(r) || thenable(r)) return false;
  const proto = Object.getPrototypeOf(r); if (proto === null || proto === Object.prototype) return false;
  const c = (proto as { constructor?: unknown }).constructor;
  return typeof c === "function" && !/\[native code\]\s*\}$/.test(Function.prototype.toString.call(c));
}
const fieldsOf = (t: object): Map<string, unknown> => { const m = new Map<string, unknown>(); for (const k of Object.keys(t)) m.set(k, (t as Record<string, unknown>)[k]); return m; };
/** The fields a method changed while a computation read: the instance's cache (re-check 14's F5). */
function readChanged(t: object, before: Map<string, unknown>): void {
  for (const k of Object.keys(t)) if (!before.has(k) || !Object.is(before.get(k), (t as Record<string, unknown>)[k])) { let s = readMade.get(t); if (!s) readMade.set(t, s = new Set()); s.add(k); }
}
/** `__rt.memo` in a development build: the equation's fn, watched for the claims its computation rests on. */
export function equation(host: WordHost, name: string | null, fn: (prev: unknown) => unknown): { fn: (prev: unknown) => unknown; made: (acc: () => unknown) => void } {
  const e: Eq = { k: "eq", name, fn, owner: host.owner(), claims: [] };
  const run = (prev: unknown): unknown => {
    const was = current; current = e; e.claims = [];
    let r: unknown;
    try { r = fn(prev); } finally { current = was; }
    // (the copy is made untracked: an answer's fields may be getters over signals — a static store's, the benchmark's
    // primitives-state — and reading them in the computation subscribed the equation to its own store, which then made
    // a new one at each write)
    if (e.claims.length && !e.off && !thenable(r)) { e.snap = host.untrack(() => kept(host, r, { n: 2000 })); watching.add(e); started(host); host.cleanup(() => { e.snap = undefined; forget(e); }); }
    else forget(e);
    return r;
  };
  return { fn: run, made: acc => { e.acc = acc; } };
}

const EVENTS = ["click", "input", "change", "keydown", "pointerup", "submit"];
const onEvent = (): void => { if (watching.size) soon(); };
function started(host: WordHost): void {
  hostOf = host;
  if (!ticker) { ticker = setInterval(() => soon(), 1000); (ticker as { unref?: () => void }).unref?.(); }
  if (!listening && typeof addEventListener === "function") {
    listening = true;
    for (const t of EVENTS) addEventListener(t, onEvent, { capture: true, passive: true });
  }
}
/** Nothing rests on a claim: no timer, no listener, no host held. */
function forget(x: Eq | Call): void {
  if (!watching.delete(x) || watching.size) return;
  if (ticker) { clearInterval(ticker); ticker = null; }
  if (timer) { clearTimeout(timer); timer = null; }
  if (listening) { listening = false; for (const t of EVENTS) removeEventListener(t, onEvent, { capture: true }); }
  hostOf = null;
}
function soon(): void {
  if (timer || !watching.size) return;
  timer = setTimeout(() => { timer = null; pass(); }, Math.max(50, lastPass + 200 - Date.now()));
  (timer as { unref?: () => void }).unref?.();
}
const claimsSaid = (cs: Claim[]): string => cs.map(c => c.pure === "import" ? `\`import pure\` says ${c.name} is pure (${c.row})` : `\`pure\` on ${c.name} (${c.where})`).join(", and ");
const fixOf = (cs: Claim[]): string => cs.map(c => c.pure === "import" ? `take ${c.name} out of \`import pure { … }\`` : `write ${c.where} without \`pure\``).join(", or ");
/** How what an equation holds and what it answers now differ, in a few words. */
function differ(held: unknown, again: unknown): string {
  const cls = (v: unknown): string | null => { if (v === null || typeof v !== "object" || Array.isArray(v)) return null; const p = Object.getPrototypeOf(v); return p && p !== Object.prototype ? (p.constructor?.name || "an instance") : null; };
  const a = cls(held), b = cls(again);
  if (a && a === b) return `answers a new ${a} whose fields differ from those of the ${a} it holds (changed in place since it was made)`;
  const one = (v: unknown): string => Array.isArray(v) ? `a list of ${v.length}` : cls(v) ? `a ${cls(v)}` : short(v);
  if (Array.isArray(held) && Array.isArray(again) && held.length === again.length) { const i = held.findIndex((x, j) => !same(x, again[j], { n: 2000 }, 0)); if (i >= 0) return `answers a list of ${held.length} whose entry ${i + 1} is ${one(again[i])} where the list it holds has ${one(held[i])}`; }
  if (held !== null && again !== null && typeof held === "object" && typeof again === "object" && !a && !b && !Array.isArray(held) && !Array.isArray(again)) { const k = [...new Set([...Object.keys(held), ...Object.keys(again)])].find(k => !same((held as Record<string, unknown>)[k], (again as Record<string, unknown>)[k], { n: 2000 }, 0)); if (k !== undefined) return `answers a record whose ${k} is ${one((again as Record<string, unknown>)[k])} where the record it holds has ${one((held as Record<string, unknown>)[k])}`; }
  return `answers ${one(again)} where it holds ${one(held)}`;
}
const staleKey = (cs: Claim[]): string => `stale ${cs.map(c => c.where).join(" ")}`;
function stale(host: WordHost, cs: Claim[], what: string, held: unknown, again: unknown): void {
  const fix = fixOf(cs);
  tell(host, staleKey(cs), `${claimsSaid(cs)}, which is false: ${what}, asked again with nothing it reads changed, ${differ(held, again)} — it went stale. A pure call is not asked again until what it is given changes, and this one answers otherwise for the same arguments since it was asked: configuration another export writes (a locale, a mode, options), or an instance it made or was given that a method changed. The page shows the old answer and says nothing. ${fix[0].toUpperCase()}${fix.slice(1)} — its call is then io: made in a handler or an action, its answer kept in a source and written again where what it depends on changes`, "MO-15d");
}
/** One pass now, whatever the timers say (a test's, or a measurement's). */
export function auditNow(): void { pass(); }
/** One pass: each live equation and call asked again, untracked, under a root of its own. */
function pass(): void {
  const host = hostOf; if (!host) return;
  lastPass = Date.now(); auditCounts.passes++;
  for (const x of [...watching]) {
    if (x.k === "eq") {
      if (!x.acc || x.off || host.disposed(x.owner)) { forget(x); continue; }
      if (told.has(staleKey(x.claims))) { forget(x); continue; }
      let held: unknown; try { held = host.untrack(x.acc); } catch { continue; }   // (pending)
      if (!watching.has(x)) continue;   // (computed again by that read, and resting on nothing now)
      let again: unknown;
      reasking.n++; auditCounts.eqs++;
      try { again = host.root(() => host.untrack(() => x.fn(held))); }
      catch (e) { if (e === PRE_ASKED) { x.off = true; forget(x); } continue; }
      finally { reasking.n--; }
      if (thenable(again)) { x.off = true; forget(x); continue; }
      if (!same(x.snap, again, { n: 2000 }, 0)) { stale(host, x.claims, x.name && !x.name.startsWith("$") ? `the equation ${x.name}` : "an equation", x.snap, again); forget(x); }
    } else {
      if (host.disposed(x.obs) || told.has(staleKey([x.claim]))) { forget(x); continue; }
      let again: unknown;
      reasking.n++; auditCounts.calls++;
      try { again = host.root(() => host.untrack(() => Reflect.apply(x.target as (...a: unknown[]) => unknown, x.self, x.args))); }
      catch { continue; }
      finally { reasking.n--; }
      if (thenable(again)) { forget(x); continue; }
      if (!same(x.snap, again, { n: 2000 }, 0)) { stale(host, [x.claim], `${x.label ?? x.claim.name}(…) in a view or an effect's inputs`, x.snap, again); forget(x); }
    }
  }
}
