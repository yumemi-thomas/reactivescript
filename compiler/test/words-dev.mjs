// 09 MO-15a (2026-12-01, the honest-words round): a development build checks a row's word the first time it matters.
// One program a word that states what is not so — `handler`, `listener(…)`, `instantiates`, `pure` (a row's, and
// `import pure`'s), and a `pure` fn that changes what it was lent — each accepted by both checkers, each told in Solid's
// development build as `FALSE_WORD [MO-15a]` naming the word, the fn, its row and the write that fixes it; in the
// production build nothing is said and the page shows what it showed before this round. Beside them, the same words
// where they are true (a timer's `handler`, a listener on an element, a hook that makes a store, a pure formatter), and a
// false `handler` called from a click handler (harmless there, not told): nothing said in either build, the same frames.
// MO-15d: seven programs whose `pure` answer goes stale later (configuration another export writes, an instance a
// method changed), told once the audit asks again; six true twins asked again and silent.
// And known limit R1 (MO-15c, revised by round D2, 2026-12-02): a router or query-client hook outside its provider is
// refused with the app's own words (`rx-types/`), and with none it is accepted — no library's shared declaration is
// shipped; Solid's development build stops it at run time.
// WORDS_TOOLS=<a checkout> runs another checkout's compiler and runtime over the same programs: the positive control
// (60e12a5e says nothing in development, and accepts both hooks outside their providers; e0161287, with the shared
// declarations, refuses them with no word of the program's).
// Needs what bench/run.mjs needs.   node compiler/test/words-dev.mjs [filter]
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const TOOLS = process.env.WORDS_TOOLS ? path.resolve(process.env.WORDS_TOOLS) : path.resolve(here, "../..");
const { ws, workspace, both, withDrafts, Runner } = await import(pathToFileURL(path.join(TOOLS, "bench/harness.mjs")).href);
if (!process.env.WORDS_TOOLS) workspace();
const root = path.join(ws, "words-dev"); rmSync(root, { recursive: true, force: true }); mkdirSync(root, { recursive: true });
const filter = process.argv[2];
let pass = 0, fail = 0;
const check = (name, ok, got) => { ok ? pass++ : fail++; console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n    ${String(typeof got === "string" ? got : JSON.stringify(got)).slice(0, 1200)}`}`); return ok; };
const sleep = ms => new Promise(res => setTimeout(res, ms));
const show = r => `crate: ${r.crate.diagnostics.map(d => `${d.code}@${d.line}`).join(",") || "accepted"} / ref: ${r.ref.diagnostics.map(d => `${d.code}@${d.line}`).join(",") || "accepted"}`;
const stage = (name, files) => {
  const dir = path.join(root, name); mkdirSync(dir, { recursive: true });
  for (const [f, text] of Object.entries(files)) { mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); writeFileSync(path.join(dir, f), text); }
  const r = both(withDrafts(path.join(dir, "main.rx")));
  return check(`${name}: accepted by both checkers`, r.agree && !r.crate.diagnostics.length && !r.ref.diagnostics.length, `${show(r)} ${r.crate.diagnostics.map(d => d.message).join(" | ").slice(0, 500)}`) ? dir : null;
};
const text = async (h, page, sel = ".out") => { try { return await Promise.race([h.text(page, sel), sleep(3000).then(() => "<no answer in 3 s>")]); } catch (e) { return `ERR ${String(e.message).slice(0, 120)}`; } };

// the library the probes import: each fn as its row says, or as its row says falsely
const LIB = {
  "lib.js": `export const onNow = (f) => { f(1); return 0 }
export const after = (ms, f) => { const id = setTimeout(() => f(1), ms); return () => clearTimeout(id) }
export const listenNow = (target, type, f) => { f(new Event(type)); return () => {} }
export const listen = (target, type, f) => { target.addEventListener(type, f); return () => target.removeEventListener(type, f) }
export const watchNow = (o) => { o.onChange(2); return 0 }
export const makePerson = (n) => new Box(n)
export const readName = (p) => p.get()
export const useTicket = () => "t" + Math.floor(Math.random() * 1e6)
class Box { constructor(v) { this.x = v } get() { return this.x } set(y) { this.x = y } }
export const makeBox = (v) => new Box(v)
export const readBox = (b) => ({ v: b.get() })
export const makeCounter = (n) => { let c = n; return { inc: () => ++c, get: () => c } }
let ticks = 0
export const stamp = (x) => x + ":" + ticks++
export const roll = (x) => x + Math.floor(Math.random() * 1e9)
export const fmt = (x) => "#" + x
export const sortIt = (xs) => { xs.sort((a, b) => a - b); return xs.length }
export const sortR = (xs) => { xs.sort((a, b) => a - b); return xs.length }
let calls = 0
export const counted = () => ++calls
`,
  "lib.d.rx": `export fn onNow(f: handler (v: number) => void): number
export fn after(ms: number, f: handler (v: number) => void): () => void
export fn listenNow(target: EventTarget, type: string, f: listener(target, type) (e: Event) => void): () => void
export fn listen(target: EventTarget, type: string, f: listener(target, type) (e: Event) => void): () => void
export fn watchNow(o: { onChange: handler (v: number) => void }): number instantiates
export fn makePerson(n: string): { get: () => string; set: (y: string) => void } instantiates
export fn readName(p: { get: () => string }): string instantiates
export fn useTicket(): string instantiates
export fn makeBox(v: number): { get: () => number; set: (y: number) => void } instantiates
export fn readBox(b: { get: () => number }): { v: number } instantiates
export fn makeCounter(n: number): { inc: () => number; get: () => number } instantiates
export pure fn stamp(x: number): string
export fn roll(x: number): number
export pure fn fmt(x: number): string
export pure fn sortIt(xs: number[]): number
export reads fn sortR(xs: number[]): number
export reads fn counted(): number
`,
};
const app = (imports, body) => ({ ...LIB, "main.rx": `import { ${imports} } from "./lib.js"\nexport default component App() {\n${body}\n}\n` });
// [name, files, steps (clicks), the development message (null: none), the production frame]
const PROBES = [
  ["handler-false", "a `handler` whose callback the fn calls at once, from an effect's apply", app("onNow", `  source n := 0
  source k := 0
  effect (n) { onNow((v) => { k := k + v }) }
  <div class="out"><button class="b" onClick={() => { n := n + 1 }}>+</button>{n} {k}</div>`), [".b"], /FALSE_WORD \[MO-15a\] `handler` on its parameter 1 is false: onNow\(…\) called it before it returned, in an effect's apply .*the row of onNow in \.\/lib\.js.*Write the row without the word/, "+1 2"],
  ["handler-field-false", "a `handler` on a field of an options record, called at once where the component is made", app("watchNow", `  source k := 0
  w = watchNow({ onChange: (v) => { k := v } })
  <div class="out">{k} {w}</div>`), [], /FALSE_WORD \[MO-15a\] `handler` on onChange \(a field of its parameter 1\) is false: watchNow\(…\) called it before it returned, where the component is made/, "2 0"],
  ["listener-false", "a `listener(…)` whose callback the fn calls at once, from an effect's apply", app("listenNow", `  source n := 0
  source k := 0
  source el: HTMLElement | null := null
  effect (n, el) { if ($1 != null) { listenNow($1, "ping", (e) => { k := k + 1 }) } }
  <div class="out" ref={(e: HTMLElement) => { el := e }}><button class="b" onClick={() => { n := n + 1 }}>+</button>{n} {k}</div>`), [".b"], /FALSE_WORD \[MO-15a\] `listener\(…\)` on its parameter 3 is false: listenNow\(…\) called it before it returned, in an effect's apply/, "+1 2"],
  ["instantiates-false", "an `instantiates` given something live whose call answers a value (review 7's b09: Formisch's getInput)", app("makePerson, readName", `  who = makePerson("Ada")
  nm = readName(who)
  <div class="out"><button class="b" onClick={() => { who.set("Bo") }}>b</button>{nm}</div>`), [".b"], /FALSE_WORD \[MO-15a\] `instantiates` on readName is false: readName\(…\) was given something live and answered "Ada", a value — .*import pure \{ readName \}/, "bAda"],
  ["instantiates-reading", "an `instantiates` given something live that answers plain data (review 7's b09b: getInput(form))", app("makeBox, readBox", `  box = makeBox(1)
  r = readBox(box)
  <div class="out"><button class="b" onClick={() => { box.set(2) }}>b</button>{r.v}</div>`), [".b"], /FALSE_WORD \[MO-15a\] `instantiates` on readBox is false: readBox\(…\) was given something live and answered a record of plain data/, "b1"],
  ["pure-false", "a row's `pure` whose fn answers otherwise for the same argument", app("stamp", `  source n := 1
  s = stamp(n)
  <div class="out">{s}</div>`), [], /FALSE_WORD \[MO-15a\] `pure` on stamp, which is false: called twice with the same arguments it answered "1:0", then "1:1".*write it without `pure`/, "1:0"],
  ["import-pure-false", "`import pure` over a fn that answers otherwise for the same argument", { ...LIB, "rnd.js": "export const roll = (x) => x + Math.floor(Math.random() * 1e9)\n", "main.rx": `import pure { roll } from "./rnd.js"\nexport default component App() {\n  source n := 1\n  s = roll(n) > 0\n  <div class="out">{s ? "yes" : "no"}</div>\n}\n` }, [], /FALSE_WORD \[MO-15a\] `import pure` says roll is pure, which is false: called twice with the same arguments.*Take roll out of `import pure \{ … \}`/, "yes"],
  ["pure-mutates", "a row's `pure` whose fn sorts what it was lent in place: the lend guard's error names the word", app("sortIt", `  source xs: number[] := [3, 1, 2]
  len = sortIt(xs)
  <div class="out">{len} {xs.join(",")}</div>`), [], /sortIt\(…\) changed what it was given — its first argument.*\(MO-10i\) — and sortIt's row says `pure` \(the row of sortIt in \.\/lib\.js\), which is false/, "3 3,1,2"],
  // 09 MO-15f: `reads` says the call writes nothing — of what it is lent too
  ["reads-mutates", "a row's `reads` whose fn sorts what it was lent, in a source's first value: the lend guard's error names the word", app("sortR", `  source xs: number[] := [3, 1, 2]
  source len := sortR(peek(xs))
  <div class="out">{len} {xs.join(",")}</div>`), [], /sortR\(…\) changed what it was given.*sortR's row says `reads` \(the row of sortR in \.\/lib\.js\), which is false/, "3 3,1,2"],
  // re-check 12 (2026-12-02): N12-5, a \`draft\` the fn keeps and changes in a timer; N12-4, a \`pure\` fn that sorts in place
  // what its \`ref\` parameter reads; N12-2, a copy a JS fn was lent, kept and changed by its next call
  ["draft-kept", "a `draft` parameter whose fn keeps the draft and changes it in a timer (re-check 12's p10)", { "move.js": "export const moveLater = (list, from, to) => { setTimeout(() => { const [x] = list.splice(from, 1); list.splice(to, 0, x) }, 30) }\n", "move.d.rx": "export fn moveLater<T>(draft list: T[], from: number, to: number): void\n", "main.rx": `import { moveLater } from "./move.js"
import { createStore } from "solid-js"
export default component App() {
  [board, setBoard] = createStore({ columns: ["todo", "doing", "done"] })
  <div class="out"><button class="b" onClick={() => { setBoard((d) => { moveLater(d.columns, 0, 2) }) }}>+</button>{board.columns.join(",")}</div>
}
` }, [".b"], /FALSE_WORD \[MO-10i\] `draft` on moveLater's 1st parameter is false: moveLater\(…\) kept the draft it was given and changed it after it returned/, "+todo,doing,done"],
  ["ref-pure-sorts", "a `pure` row whose fn sorts in place what its `ref` parameter reads (re-check 12's p09)", { "sorted.js": "export const sortedBy = (list, cmp) => () => list().sort(cmp)\n", "sorted.d.rx": "export pure fn sortedBy<T>(ref list: T[], comparator: (a: T, b: T) => number): ref T[]\n", "main.rx": `import { sortedBy } from "./sorted.js"
export default component App() {
  source names := ["pear", "apple", "fig"]
  sorted = sortedBy(names, (a, b) => a.localeCompare(b))
  <div class="out"><button class="b" onClick={() => { names := [...names, "banana"] }}>+</button>{sorted.join(",")}</div>
}
` }, [".b"], /FALSE_WORD \[MO-15a\] `pure` on sortedBy, which is false: it changed in place what its 1st parameter reads \(`ref`\)/, "+pear,apple,fig,banana"],
  ["lent-kept", "a JS fn that keeps the copy it was lent and changes it on its next call (re-check 12's p17)", { "keep.js": "let kept = null\nexport const remember = (xs) => { kept = xs }\nexport const appendLater = (x) => { kept.push(x); return kept.length }\n", "main.rx": `import { remember, appendLater } from "./keep.js"
export default component App() {
  source items := ["a"]
  source n := 0
  <div class="out"><button class="r" onClick={() => { remember(items) }}>r</button><button class="p" onClick={() => { n := appendLater("b") }}>p</button>{items.join(",")} {n}</div>
}
` }, [".r", ".p"], /remember\(…\) kept what it was given — its 1st argument, a copy of the program's state — and it was changed after the call returned \(its length is 2 now\)/, "rpa 2"],
];
// the same words where they are true, and a false `handler` where it harms nothing: nothing said in either build
const TWINS = [
  ["handler-true", app("after", `  source n := 0
  source k := 0
  effect (n) { after(10, (v) => { k := k + v }) }
  <div class="out"><button class="b" onClick={() => { n := n + 1 }}>+</button>{n} {k}</div>`), [".b"], "+1 2"],
  ["listener-true", app("listen", `  source n := 0
  source k := 0
  source el: HTMLElement | null := null
  effect (n, el) { if ($1 != null) { listen($1, "ping", (e) => { k := k + 1 }) } }
  <div class="out" ref={(e: HTMLElement) => { el := e }}><button class="b" onClick={() => { n := n + 1 }}>+</button>{n} {k}</div>`), [".b"], "+1 0"],
  ["handler-false-in-a-handler", app("onNow", `  source k := 0
  <div class="out"><button class="b" onClick={() => { onNow((v) => { k := cur => cur + v }) }}>+</button>{k}</div>`), [".b"], "+1"],
  ["instantiates-true", app("makeCounter", `  c = makeCounter(5)
  source shown := 0
  <div class="out"><button class="b" onClick={() => { shown := c.inc() }}>+</button>{shown}</div>`), [".b"], "+6"],
  ["instantiates-true-id", app("useTicket", `  t = useTicket()
  <div class="out">{len(t) > 1 ? "id" : "none"}</div>`), [], "id"],
  // (09 MO-15f: a `reads` call that answers otherwise each time is not called twice, nor asked again: 1, then 2 from the handler)
  ["reads-true", app("counted", `  source c := counted()
  <div class="out"><button class="b" onClick={() => { c := counted() }}>+</button>{c}</div>`), [".b"], "+2"],
  ["pure-true", app("fmt", `  source n := 1
  s = fmt(n)
  <div class="out"><button class="b" onClick={() => { n := n + 1 }}>+</button>{s}</div>`), [".b", ".b"], "+#3"],
];

// 09 MO-15d: an answer that goes stale later — configuration another export writes, an instance a method changed. The
// check above (the first calls twice, at once) says nothing of any of them; the re-ask audit asks again what rests on
// the claim after the page has had a turn, and tells. [name, what, files, clicks, the development message, the frame]
const BOARD = {
  "board.js": `export class Board { constructor() { this.side = "w"; this.moves = [] } turn() { return this.side } move(m) { this.moves.push(m); this.side = this.side === "w" ? "b" : "w" } }
export class Point { constructor(x) { this.x = x } plus(d) { return new Point(this.x + d) } }
`,
  "board.d.rx": `export pure class Board(): { turn: () => string; move: (m: string) => void }
export pure class Point(x: number): { x: number; plus: (d: number) => Point }
`,
};
const DAY = `new Date(2026, 10, 30)`;
const FMT = {
  "fmt.js": `let locale = "en"\nexport const fmt = { setLocale(l) { locale = l }, money(n) { return locale === "en" ? "$" + n : n + " €" } }\n`,
  "fmt.d.ts": `export declare const fmt: { setLocale(l: string): void; money(n: number): string }\n`,
};
// re-check 14's F5: an index that keeps its last query, as Fuse 7.5's \`search()\` does, made by a fn whose row says \`pure\`
const INDEX = {
  "idx.js": `class Index { constructor(xs) { this.xs = xs; this._lastQuery = null; this._lastHits = null } search(q) { if (this._lastQuery === q) return this._lastHits; this._lastQuery = q; this._lastHits = this.xs.filter((x) => x.includes(q)); return this._lastHits } }\nexport const makeIndex = (xs) => new Index(xs)\n`,
  "idx.d.rx": `export pure fn makeIndex(xs: readonly string[]): { search: (q: string) => string[] }\n`,
};
const STALE = [
  ["stale-format", "date-fns `format` in an equation, after `setDefaultOptions` in a handler", { "main.rx": `import pure { format } from "date-fns"
import { setDefaultOptions } from "date-fns"
import { fr } from "date-fns/locale"
export default component App() {
  source n := 0
  d = format(${DAY}, "PPPP")
  <div class="out"><button class="b" onClick={() => { setDefaultOptions({ locale: fr }); n := n + 1 }}>+</button>{n} {d}</div>
}
` }, [".b"], /FALSE_WORD \[MO-15d\] `import pure` says format is pure \(date-fns\), which is false: the equation d, asked again with nothing it reads changed, answers "lundi 30 novembre 2026" where it holds "Monday, November 30th, 2026" — it went stale\..*Take format out of `import pure \{ … \}`/, "+1 Monday, November 30th, 2026"],
  ["stale-format-view", "date-fns `format` called in a view, after `setDefaultOptions`", { "main.rx": `import pure { format } from "date-fns"
import { setDefaultOptions } from "date-fns"
import { fr } from "date-fns/locale"
export default component App() {
  source n := 0
  <div class="out"><button class="b" onClick={() => { setDefaultOptions({ locale: fr }); n := n + 1 }}>+</button>{n} {format(${DAY}, "PPPP")}</div>
}
` }, [".b"], /FALSE_WORD \[MO-15d\] `import pure` says format is pure \(date-fns\), which is false: format\(…\) in a view or an effect's inputs, asked again .*answers "lundi 30 novembre 2026" where it holds "Monday, November 30th, 2026" — it went stale/, "+1 Monday, November 30th, 2026"],
  ["stale-marked", "`marked`'s `parse` in an equation, after `use({ breaks: true })`", { "main.rx": `import pure { parse } from "marked"
import { use as markedUse } from "marked"
export default component App() {
  source n := 0
  h = parse("a\\nb")
  <div class="out"><button class="b" onClick={() => { markedUse({ breaks: true }); n := n + 1 }}>+</button>{n} {h.includes("<br>") ? "br" : "nl"}</div>
}
` }, [".b"], /FALSE_WORD \[MO-15d\] `import pure` says parse is pure \(marked\), which is false: the equation h, asked again .*answers "<p>a<br>b<\/p>\\n" where it holds "<p>a\\nb<\/p>\\n" — it went stale/, "+1 nl"],
  ["stale-marked-method", "`marked.parse(…)` of `import pure { marked }` in an equation, after `marked.use(…)`", { "main.rx": `import pure { marked } from "marked"
export default component App() {
  source n := 0
  h = marked.parse("a\\nb")
  <div class="out"><button class="b" onClick={() => { marked.use({ breaks: true }); n := n + 1 }}>+</button>{n} {h.includes("<br>") ? "br" : "nl"}</div>
}
` }, [".b"], /FALSE_WORD \[MO-15d\] `import pure` says marked is pure \(marked\), which is false: the equation h, asked again .*— it went stale/, "+1 nl"],
  // (re-check 13's N13-6, 2026-12-02: the same method called in a view — `{marked.parse(text)}` — was not asked again)
  ["stale-marked-method-view", "`marked.parse(…)` of `import pure { marked }` called in a view, after `marked.use(…)` (re-check 13's q23)", { "main.rx": `import pure { marked } from "marked"
export default component App() {
  source n := 0
  <div class="out"><button class="b" onClick={() => { marked.use({ breaks: true }); n := n + 1 }}>+</button>{n} {String(marked.parse("a\\nb")).includes("<br>") ? "br" : "nl"}</div>
}
` }, [".b"], /FALSE_WORD \[MO-15d\] `import pure` says marked is pure \(marked\), which is false: marked\.parse\(…\) in a view or an effect's inputs, asked again .*— it went stale/, "+1 nl"],
  ["stale-decimal", "`new Decimal(1).div(3)` in an equation, after `Decimal.set({ precision: 5 })`", { "main.rx": `import pure Decimal from "decimal.js"
export default component App() {
  source n := 0
  x = new Decimal(1).div(3).toString()
  <div class="out"><button class="b" onClick={() => { Decimal.set({ precision: 5 }); n := n + 1 }}>+</button>{n} {x}</div>
}
` }, [".b"], /FALSE_WORD \[MO-15d\] `import pure` says Decimal is pure \(decimal\.js\), which is false: the equation x, asked again .*answers "0\.33333" where it holds "0\.33333333333333333333" — it went stale/, "+1 0.33333333333333333333"],
  ["stale-instance", "a mutable instance of a class whose row says `pure` (a chess.js-style board), changed by a method in a handler", { ...BOARD, "main.rx": `import { Board } from "./board.js"
export default component App() {
  game = new Board()
  t = game.turn()
  <div class="out"><button class="b" onClick={() => { game.move("e4") }}>+</button>{t}</div>
}
` }, [".b"], /FALSE_WORD \[MO-15d\] `pure` on Board \(the row of Board in \.\/board\.js\), which is false: the equation t, asked again with nothing it reads changed, answers "b" where it holds "w" — it went stale/, "+w"],
  ["stale-chess", "chess.js's `Chess` claimed pure: the board after `move(\"e4\")`", { "main.rx": `import pure { Chess } from "chess.js"
export default component App() {
  game = new Chess()
  t = game.turn()
  <div class="out"><button class="b" onClick={() => { game.move("e4") }}>+</button>{t} {game.get("e4")?.type ?? "-"}</div>
}
` }, [".b"], /FALSE_WORD \[MO-15d\] `import pure` says Chess is pure \(chess\.js\), which is false: the equation t, asked again with nothing it reads changed, answers "b" where it holds "w" — it went stale/, "+w -"],
  // re-check 14's F2: an `import pure` of a plain object of methods (s20) — its method in a view, and in an equation
  ["stale-object-import", "`fmt.money(…)` of `import pure { fmt }`, a plain object of methods, in a view, after `fmt.setLocale(\"de\")` (re-check 14's s20)", { ...FMT, "main.rx": `import pure { fmt } from "./fmt.js"
export default component App() {
  source price := 5
  <div class="out"><button class="b" onClick={() => { fmt.setLocale("de") }}>de</button>{fmt.money(price)}</div>
}
` }, [".b"], /FALSE_WORD \[MO-15d\] `import pure` says fmt is pure \(\.\/fmt\.js\), which is false: fmt\.money\(…\) in a view or an effect's inputs, asked again .*answers "5 €" where it holds "\$5" — it went stale/, "de$5"],
  ["stale-object-import-equation", "the same in an equation", { ...FMT, "main.rx": `import pure { fmt } from "./fmt.js"
export default component App() {
  source price := 5
  shown = fmt.money(price)
  <div class="out"><button class="b" onClick={() => { fmt.setLocale("de") }}>de</button>{shown}</div>
}
` }, [".b"], /FALSE_WORD \[MO-15d\] `import pure` says fmt is pure \(\.\/fmt\.js\), which is false: the equation shown, asked again .*answers "5 €" where it holds "\$5" — it went stale/, "de$5"],
];
// what rests on a claim that is true, asked again and silent: valibot's constructors (a fresh schema each call, alike),
// a formatter whose configuration is frozen where it is made, date-fns' format given its locale (the default changed
// beside it), an immutable instance, a mutable one only handlers call (r9's d07: TanStack Pacer's Debouncer), an equation that reads its own previous value (not asked again)
const STALE_TWINS = [
  ["valibot-schema", { "main.rx": `import pure { object, string, minLength, pipe, safeParse } from "valibot"
export default component App() {
  source who := "a"
  schema = object({ name: pipe(string(), minLength(2)) })
  ok = safeParse(schema, { name: who }).success
  <div class="out"><button class="b" onClick={() => { who := who + "b" }}>+</button>{ok ? "ok" : "short"}</div>
}
` }, [".b", ".b"], "+ok"],
  ["frozen-formatter", { "fmt.js": `const nf = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2 })\nexport const money = (x) => "$" + nf.format(x)\n`, "fmt.d.rx": `export pure fn money(x: number): string\n`, "main.rx": `import { money } from "./fmt.js"
export default component App() {
  source n := 1
  s = money(n)
  <div class="out"><button class="b" onClick={() => { n := n + 1 }}>+</button>{s} {money(n * 2)}</div>
}
` }, [".b", ".b"], "+$3.00 $6.00"],
  ["format-given-its-locale", { "main.rx": `import pure { format } from "date-fns"
import { setDefaultOptions } from "date-fns"
import { fr, enUS } from "date-fns/locale"
export default component App() {
  source n := 0
  d = format(${DAY}, "PPPP", { locale: enUS })
  <div class="out"><button class="b" onClick={() => { setDefaultOptions({ locale: fr }); n := n + 1 }}>+</button>{n} {d}</div>
}
` }, [".b"], "+1 Monday, November 30th, 2026"],
  ["immutable-instance", { ...BOARD, "main.rx": `import { Point } from "./board.js"
export default component App() {
  source n := 0
  p = new Point(1).plus(n)
  <div class="out"><button class="b" onClick={() => { n := n + 1 }}>+</button>{p.x}</div>
}
` }, [".b", ".b"], "+3"],
  ["instance-in-handlers", { ...BOARD, "main.rx": `import { Board } from "./board.js"
export default component App() {
  game = new Board()
  source shown := "w"
  <div class="out"><button class="b" onClick={() => { game.move("e4"); shown := game.turn() }}>+</button>{shown}</div>
}
` }, [".b", ".b"], "+w"],
  ["instance-own-cache", { ...INDEX, "main.rx": `import { makeIndex } from "./idx.js"
export default component App() {
  source items: string[] := ["dune", "kindred", "solaris"]
  source q := "d"
  idx = makeIndex(items)
  hits = idx.search(q)
  <div class="out"><button class="b" onClick={() => { q := q == "d" ? "so" : "d" }}>+</button>{hits.join(",")} {idx.search("in").length}</div>
}
` }, [".b", ".b", ".b"], "+solaris 1"],
  ["pre-over-a-claim", { "main.rx": `import pure { format } from "date-fns"
export default component App() {
  source n := 0
  log = (pre log -> "") + format(new Date(2026, 10, n + 1), "d")
  <div class="out"><button class="b" onClick={() => { n := n + 1 }}>+</button>{log}</div>
}
` }, [".b", ".b"], "+123"],
];

async function run(dir, clicks, production) {
  const h = new Runner(dir, "main.rx", undefined, { production });
  try {
    const page = await h.open(await h.serve()); await sleep(400);
    for (const c of clicks) { try { await page.click(c, { timeout: 3000 }); } catch (e) { h.problems.push(`click ${c}: ${String(e.message).split("\n")[0]}`); } await sleep(300); }
    return { seen: await text(h, page), problems: [...h.problems], said: [...(h.said ?? [])] };
  } catch (e) { return { seen: `run threw: ${String(e.message ?? e).slice(0, 200)}`, problems: [...h.problems], said: [...(h.said ?? [])] }; }
  finally { await h.close().catch(() => {}); }
}
const counts = { told: 0, probes: 0, stale: 0, staleProbes: 0 };
for (const [name, what, files, clicks, said, rest] of PROBES) {
  if (filter && !name.includes(filter)) continue;
  const dir = stage(name, files); if (!dir) continue;
  counts.probes++;
  const dev = await run(dir, clicks, false), prod = await run(dir, clicks, true);
  const hit = dev.said.filter(p => said.test(p));
  if (hit.length) counts.told++;
  if (!hit.length && process.env.WORDS_SHOW) console.log(dev.said);
  check(`${name} (development): ${what} — told once, naming the word, the fn, its row and the fix`, hit.length >= 1 && dev.said.filter(p => /FALSE_WORD \[/.test(p)).length <= 1, dev);   // (the guard's error is said twice where it halts the mount: the page's error and the mount's)
  check(`${name} (production): nothing said, and the page shows ${JSON.stringify(rest)} as before`, !prod.problems.length && prod.seen === rest, prod);
}
for (const [name, what, files, clicks, said, rest] of STALE) {
  if (filter && !name.includes(filter)) continue;
  const dir = stage(name, files); if (!dir) continue;
  counts.staleProbes++;
  const dev = await run(dir, clicks, false), prod = await run(dir, clicks, true);
  const hit = dev.said.filter(p => said.test(p));
  if (hit.length) counts.stale++;
  if (!hit.length && process.env.WORDS_SHOW) console.log(dev.said);
  check(`${name} (development): ${what} — told once it went stale, naming the import, the specifier and the word`, hit.length === 1 && dev.said.filter(p => /FALSE_WORD \[/.test(p)).length === 1 && dev.seen === rest, dev);
  check(`${name} (production): nothing said, and the page shows ${JSON.stringify(rest)} as before`, !prod.problems.length && prod.seen === rest, prod);
}
for (const [name, files, clicks, rest] of [...TWINS, ...STALE_TWINS]) {
  if (filter && !name.includes(filter)) continue;
  const dir = stage(name, files); if (!dir) continue;
  for (const production of [false, true]) {
    const r = await run(dir, clicks, production);
    check(`${name} (${production ? "production" : "development"}): nothing said, the page shows ${JSON.stringify(rest)}`, !r.problems.length && r.seen === rest, r);
  }
}
// 09 MO-15c (round D2): known limit R1 — a hook of the router, or of the query client, in a component the app renders
// outside the provider is CONTEXT_NOT_FOUND with the app's own words, `uses` on the hook and `provides` on what gives it,
// over the draft (which declares the context); inside it, accepted. With no word, both are accepted (the limit, open).
const R1 = [
  ["R1-router", `import { createRouter, useParams } from "@solidjs/router"
component Page() {
  p = useParams()
  <p>{p.id}</p>
}
Router = createRouter({ routes: [{ path: "/:id", component: Page }] })
export default component App() {
  <div class="out">PAGE<Router /></div>
}
`],
  ["R1-query", `import { QueryClientProvider, useQuery } from "@tanstack/solid-query"
import { queryClient, fetchN } from "./api.js"
component Count() {
  q = useQuery({ queryKey: ["n"], queryFn: fetchN })
  <p>{q.isFetching ? "…" : "ok"}</p>
}
export default component App() {
  <div class="out">PAGE<QueryClientProvider client={queryClient}><span>in</span></QueryClientProvider></div>
}
`],
];
// (the app's words, as guide/libraries.md writes them)
const R1_WORDS = {
  "R1-router": { "rx-types/@solidjs/router.d.rx": "//@ for @solidjs/router ^2.0.1\nextend fn createRouter provides(router)\nextend fn useParams uses(router)\n" },
  "R1-query": { "rx-types/@tanstack/solid-query.d.rx": "//@ for @tanstack/solid-query ^6.0.0-rc.6\nextend component QueryClientProvider provides(queryClient)\nextend fn useQuery uses(queryClient)\n" },
};
const R1_API = {
  "api.js": `import { QueryClient } from "@tanstack/solid-query"\nexport const queryClient = new QueryClient()\nexport async function fetchN() { return 1 }\n`,
  "api.d.rx": `export const queryClient: typeof import("./api.js").queryClient\nexport fn fetchN(): Promise<number>\n`,
};
for (const [name, text] of R1) {
  if (filter && !name.includes(filter)) continue;
  const tag = name === "R1-router" ? "<Page />" : "<Count />";
  for (const words of [true, false]) for (const [where, src] of [["outside the provider", text.replace("PAGE", tag)], ["inside it", name === "R1-router" ? text.replace("PAGE", "") : text.replace("PAGE", "").replace("<span>in</span>", tag)]]) {
    const dir = path.join(root, `${name}-${where.split(" ")[0]}-${words ? "words" : "none"}`); mkdirSync(dir, { recursive: true }); writeFileSync(path.join(dir, "main.rx"), src);
    for (const [f, t] of Object.entries({ ...R1_API, ...(words ? R1_WORDS[name] : {}) })) { mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); writeFileSync(path.join(dir, f), t); }
    const r = both(withDrafts(path.join(dir, "main.rx"))), codes = d => d.map(x => x.code);
    const want = where === "inside it" || !words ? [] : ["CONTEXT_NOT_FOUND"];
    check(`${name}: a hook ${where} — ${want.length ? "CONTEXT_NOT_FOUND" : "accepted"} by both checkers, ${words ? "with the app's words" : "with no word (the limit)"}`, r.agree && JSON.stringify([...new Set(codes(r.crate.diagnostics))]) === JSON.stringify(want) && JSON.stringify([...new Set(codes(r.ref.diagnostics))]) === JSON.stringify(want), show(r));
  }
}

rmSync(root, { recursive: true, force: true });
console.log(`\nfalse words told in development: ${counts.told} of ${counts.probes}; stale answers told (MO-15d): ${counts.stale} of ${counts.staleProbes}`);
console.log(`${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
