// 99 (2026-12-03, re-check 8's C2): "every refusal prints a fix that works when pasted", as a property of the tool and not
// of the apps a review met. Two halves:
//  - `inventory()`: every diagnostic code whose message prints a spelling (a backticked piece of a program, a row, an
//    import, a command), read off the sources of both checkers and of rx-tsc and rx-declare — the codes this file owes a
//    case to;
//  - `CASES`: minimal programs, none of them a review's app, each refused with one code in one of its variants, and the
//    way its spelling is pasted — the text in the message's backticks, never one written here — applied as the message
//    says where, until the program is accepted by rx-tsc and both checkers (some are then run in Chromium too).
// The declarations' codes are met in each place a callee's row can be: a parameter, an options field, an index
// signature, a class's constructor; a local module with a draft and without one; a package with types (rx-tsc's
// generated draft) and without. compiler/test/pasted.mjs runs them, and fails where a code that prints a spelling has
// no case and is not in OPEN, the codes this file has not met yet (each with why): a ratchet, as scripts/structure.json.
import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

// ---------------------------------------------------------------- the inventory
const SOURCES = {
  crate: ["compiler/src/check.rs", "compiler/src/modules.rs", "compiler/src/parse.rs", "compiler/src/overlay.rs", "compiler/src/awaits.rs", "compiler/src/origins.rs", "compiler/src/infer.rs", "compiler/src/extends.rs", "compiler/src/project.rs", "compiler/src/app.rs"],
  ref: ["ref/src/check.ts", "ref/src/modules.ts", "ref/src/parse.ts", "ref/src/overlay.ts", "ref/src/infer.ts"],
  tools: dir => readdirSync(dir).filter(f => f.endsWith(".js")).map(f => path.join("tooling/rx-language-server/src", f)).concat(["tooling/rx-language-server/bin/tsc.js", "tooling/rx-language-server/bin/declare.js"]),
};
/** A backticked piece of a message that is something to write: code, a row, an import, a command (not a name alone). */
const spelling = t => /[({=:<\[]|^(import|export|extend|npx|peek|latest|action|source|effect|try|let|fn|pure|handler|await|guess|errored|loading|use|provide|context|error|component)\b/.test(t) && !/^[A-Z][A-Z_0-9]+$/.test(t);
/** Each code a message is made for, the side that makes it, and whether a message of it prints a spelling. A code is one
 *  guide/diagnostics.md or spec/99-diagnostics.md documents, met as a string in the sources of a side; whether it prints a
 *  spelling is read off the text after each place it is met (a heuristic, said as one: the list is what this file owes a
 *  case to, and a code it lists wrongly is listed OPEN with why). */
export function inventory(repo) {
  const known = new Set([...readFileSync(path.join(repo, "guide/diagnostics.md"), "utf8").matchAll(/^### ([A-Z][A-Z0-9_]+)$/gm)].map(m => m[1])
    .concat([...readFileSync(path.join(repo, "spec/99-diagnostics.md"), "utf8").matchAll(/`([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)`/g)].map(m => m[1])));
  const out = new Map();
  const files = [...SOURCES.crate.map(f => ["crate", f]), ...SOURCES.ref.map(f => ["ref", f]), ...SOURCES.tools(path.join(repo, "tooling/rx-language-server/src")).map(f => ["rx-tsc", f])];
  for (const [side, f] of files) {
    let s; try { s = readFileSync(path.join(repo, f), "utf8"); } catch { continue; }
    for (const m of s.matchAll(/"([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+|PARSE|UNBOUND|CYCLE)"/g)) {
      const code = m[1]; if (!known.has(code)) continue;
      const near = s.slice(m.index, m.index + 3000).split("\n").slice(0, 6).join(" ");
      const o = out.get(code) ?? { code, sides: new Set(), spells: false };
      o.sides.add(side);
      if ([...near.matchAll(/\\?`([^`\\]{3,})\\?`/g)].some(x => spelling(x[1]))) o.spells = true;
      out.set(code, o);
    }
  }
  return [...out.values()].sort((a, b) => a.code.localeCompare(b.code)).map(o => ({ ...o, sides: [...o.sides].sort() }));
}

// ---------------------------------------------------------------- what a case is made of
const TSCONFIG = JSON.stringify({ compilerOptions: { jsx: "preserve", jsxImportSource: "@solidjs/web", strict: true, noImplicitAny: true, target: "ES2022", module: "ESNext", moduleResolution: "Bundler", allowImportingTsExtensions: true, noEmit: true, skipLibCheck: true, lib: ["ES2024", "DOM", "DOM.Iterable"], types: [] }, include: ["**/*.rx", "**/*.d.ts"], exclude: ["node_modules", "dist", ".build"] }, null, 2);
/** A package installed for the case: its code, and its TypeScript types where it ships them (`types: undefined`: none). */
const pkg = (name, js, types, more = {}) => ({
  [`node_modules/${name}/package.json`]: JSON.stringify({ name, version: "1.0.0", type: "module", exports: { ".": { ...(types !== undefined ? { types: "./index.d.ts" } : {}), default: "./index.js" } }, ...more }),
  [`node_modules/${name}/index.js`]: js,
  ...(types !== undefined ? { [`node_modules/${name}/index.d.ts`]: types } : {}),
});
// a bus whose callbacks are kept and called by another export: nothing in the code shows when, so no word is read
const BUS_JS = `const subs = new Set()\nexport const listen = (cb) => { subs.add(cb); return () => { subs.delete(cb) } }\nexport const fire = () => { for (const f of subs) f() }\nexport const watch = (opts) => { subs.add(opts.onFire); return () => { subs.delete(opts.onFire) } }\nexport const bind = (map) => { const fs = Object.values(map); for (const f of fs) subs.add(f); return () => { for (const f of fs) subs.delete(f) } }\nexport class Watcher { constructor(opts) { this.f = opts.onFire; subs.add(this.f) } stop() { subs.delete(this.f) } }\n`;
const BUS_DTS = `export declare function listen(cb: () => void): () => void\nexport declare function fire(): void\nexport declare function watch(opts: { onFire: () => void }): () => void\nexport type KeyMap = { [key: string]: (e: string) => void }\nexport declare function bind(map: KeyMap): () => void\nexport declare class Watcher { constructor(opts: { onFire: () => void }); stop(): void }\n`;
// what computes — a scorer, a fuzzy index — that nothing in the code shows to only compute (it writes a module's counter)
const CALC_JS = `let calls = 0\nexport const score = (s) => { calls++; return s.length * 2 }\nexport const makeThing = (n) => ({ n, calls })\nexport default class Index { constructor(xs) { calls++; this.xs = [...xs] } find(q) { return this.xs.filter(x => x.includes(q)) } }\nexport class Engine { constructor(k) { calls++; this.k = k } run(x) { return x * this.k } }\n`;
const CALC_DTS = `export declare function score(s: string): number\nexport declare function makeThing(n: number): { n: number; calls: number }\nexport default class Index { constructor(xs: string[]); find(q: string): string[] }\nexport declare class Engine { constructor(k: number); run(x: number): number }\n`;
// M-1 (re-check 11): a class's static method in an equation (luxon's `DateTime.fromISO`, decimal.js's `Decimal.max`) — a
// class with a row in its draft, and one with a private constructor, which the draft gives no row (luxon's DateTime): the
// message printed `export pure fn X.<method>(…)`, which no row file can hold
const STATIC_JS = `let calls = 0\nexport class Stamp { static parse(s) { calls++; return s + "!" } constructor(s) { this.s = s } }\nexport class Moment { static of(s) { calls++; return "m:" + s } constructor() { this.t = calls } }\n`;
const STATIC_DTS = `export declare class Stamp { constructor(s: string); static parse(s: string): string }\nexport declare class Moment { private constructor(); static of(s: string): string }\n`;
/** @reactivescript/std as an install has it (10 SV-7f): its package and its modules, rows beside each */
const STD = (() => { const std = new URL("../../std/", import.meta.url), out = { "node_modules/@reactivescript/std/package.json": readFileSync(new URL("package.json", std), "utf8") }; for (const f of readdirSync(new URL("src/", std))) out[`node_modules/@reactivescript/std/src/${f}`] = readFileSync(new URL(`src/${f}`, std), "utf8"); return out; })();
const app = body => `export default component App() {\n${body}\n}\n`;
// R9-2 (2026-12-04, re-check 9's d07): a class generic in its callback, which rx-declare drafts by its place
// (`...args: ConstructorParameters<…>`), whose callback runs later (a debouncer); and a fn given a list of callbacks
const LATER_JS = `const subs = new Set()\nexport class Debouncer { constructor(fn, opts) { this.fn = fn; this.wait = opts.wait } maybeExecute(...a) { clearTimeout(this.t); this.t = setTimeout(() => this.fn(...a), this.wait) } }\nexport const keepAll = (fns) => { for (const f of fns) subs.add(f); return () => { for (const f of fns) subs.delete(f) } }\nexport const fire = () => { for (const f of subs) f() }\n`;
const LATER_DTS = `export declare class Debouncer<TFn extends (...args: any[]) => any> { constructor(fn: TFn, opts: { wait: number }); maybeExecute(...args: Parameters<TFn>): void }\nexport declare function keepAll(fns: (() => void)[]): () => void\nexport declare function fire(): void\n`;

// the effect that subscribes while open, and whose callback closes it: a loop unless the callback runs later (C-3)
const LOOP = (call, imp = `import { listen, fire, watch, bind, Watcher } from "kit"`) => `${imp}\n${app(`  source open := true\n  source n := 0\n  effect (open) {\n    if ($0) {\n      let off = ${call}\n      return () => { off() }\n    }\n  }\n  <div class="out">{open ? "open" : "shut"} {n}<button class="fire" onClick={() => { fire() }}>fire</button></div>`)}`;

/** The declaration family: each refused at its first pass, and pasted until accepted. `take`: which of the spellings a
 *  message offers is pasted (a message may print two ways through, each of which is tested by a case of its own). */
export const CASES = [
  // ---- IO_IN_REACTIVE: a call of JavaScript in a view or an equation
  { name: "io/package-with-types/import-pure", code: "IO_IN_REACTIVE", take: ["import"], files: { ...pkg("kit", CALC_JS, CALC_DTS), "main.rx": `import { score } from "kit"\n${app(`  source s := "ab"\n  x = score(s)\n  <p class="out">{x}</p>`)}` }, want: /^4$/ },
  { name: "io/package-with-types/extend-pure", code: "IO_IN_REACTIVE", take: ["extend"], files: { ...pkg("kit", CALC_JS, CALC_DTS), "main.rx": `import { score } from "kit"\n${app(`  source s := "ab"\n  x = score(s)\n  <p class="out">{x}</p>`)}` } },
  { name: "io/package-with-types/aliased", code: "IO_IN_REACTIVE", take: ["import"], files: { ...pkg("kit", CALC_JS, CALC_DTS), "main.rx": `import { score as rank, makeThing } from "kit"\n${app(`  source s := "abc"\n  x = rank(s)\n  <p class="out">{x}</p>`)}` }, want: /^6$/ },
  { name: "io/package-without-types", code: "IO_IN_REACTIVE", take: ["command", "hand", "row"], files: { ...pkg("kit", CALC_JS), "main.rx": `import { score } from "kit"\n${app(`  source s := "ab"\n  x = score(s)\n  <p class="out">{x}</p>`)}` }, want: /^4$/ },
  { name: "io/local-module-without-draft", code: "IO_IN_REACTIVE", take: ["command", "row"], files: { "calc.js": CALC_JS, "calc.d.ts": CALC_DTS, "main.rx": `import { score } from "./calc.js"\n${app(`  source s := "ab"\n  x = score(s)\n  <p class="out">{x}</p>`)}` }, want: /^4$/ },
  { name: "io/local-module-with-draft", code: "IO_IN_REACTIVE", take: ["row"], files: { "calc.js": CALC_JS, "calc.d.ts": CALC_DTS, "calc.d.rx": "export fn score(s: string): number\n", "main.rx": `import { score } from "./calc.js"\n${app(`  source s := "ab"\n  x = score(s)\n  <p class="out">{x}</p>`)}` }, want: /^4$/ },
  { name: "io/package-own-declaration", code: "IO_IN_REACTIVE", take: ["extend"], files: { ...pkg("kit", CALC_JS, CALC_DTS), "node_modules/kit/index.d.rx": "export fn score(s: string): number\nexport fn makeThing(n: number): { n: number; calls: number }\n", "main.rx": `import { score } from "kit"\n${app(`  source s := "ab"\n  x = score(s)\n  <p class="out">{x}</p>`)}` } },
  { name: "io/class-default-import", code: "IO_IN_REACTIVE", take: ["import"], files: { ...pkg("kit", CALC_JS, CALC_DTS), "main.rx": `import Index from "kit"\n${app(`  source xs := ["apple", "pear"]\n  source q := "p"\n  idx = new Index(xs)\n  hits = idx.find(q)\n  <p class="out">{hits.join(",")}</p>`)}` }, want: /^apple,pear$/ },
  { name: "io/class-named/extend-pure", code: "IO_IN_REACTIVE", take: ["extend"], files: { ...pkg("kit", CALC_JS, CALC_DTS), "main.rx": `import { Engine } from "kit"\n${app(`  source k := 3\n  e = new Engine(k)\n  y = e.run(2)\n  <p class="out">{y}</p>`)}` } },
  { name: "io/class-static/import-pure", code: "IO_IN_REACTIVE", take: ["import"], files: { ...pkg("kit", STATIC_JS, STATIC_DTS), "main.rx": `import { Stamp } from "kit"\n${app(`  source s := "ab"\n  x = Stamp.parse(s)\n  <p class="out">{x}</p>`)}` }, want: /^ab!$/ },
  { name: "io/class-static/extend-pure", code: "IO_IN_REACTIVE", take: ["extend"], files: { ...pkg("kit", STATIC_JS, STATIC_DTS), "main.rx": `import { Stamp } from "kit"\n${app(`  source s := "ab"\n  x = Stamp.parse(s)\n  <p class="out">{x}</p>`)}` }, want: /^ab!$/ },
  { name: "io/class-static/no-row", code: "IO_IN_REACTIVE", take: ["import"], files: { ...pkg("kit", STATIC_JS, STATIC_DTS), "main.rx": `import { Moment } from "kit"\n${app(`  source s := "ab"\n  x = Moment.of(s)\n  <p class="out">{x}</p>`)}` }, want: /^m:ab$/ },
  { name: "io/bound-makes-state/instantiates", code: "IO_IN_REACTIVE", take: ["extend-instantiates"], files: { ...pkg("kit", CALC_JS, CALC_DTS), "main.rx": `import { makeThing } from "kit"\n${app(`  t = makeThing(2)\n  <p class="out" onClick={() => { console.log(t.n) }}>{t.n}</p>`)}` } },
  // R9-1 (2026-12-04, re-check 9): a class whose instance lives with the component, `extend class C instantiates` (the
  // io message's first spelling for a class, and the guide's ReactiveMap): constructed, `new` — it was called as a function,
  // and the mount threw "Class constructor Engine cannot be invoked without 'new'"; run, in both builds
  { name: "io/class-instantiates/draft", code: "IO_IN_REACTIVE", take: ["extend-instantiates"], files: { ...pkg("kit", CALC_JS, CALC_DTS), "main.rx": `import { Engine } from "kit"\n${app(`  source n := 0\n  e = new Engine(3)\n  <div class="out">{n}<button class="run" onClick={() => { n := e.run(2) }}>run</button></div>`)}` }, steps: [{ click: ".run" }], want: /^6run$/ },
  { name: "io/class-instantiates/own-row", code: "IO_IN_REACTIVE", take: ["row-instantiates"], files: { "calc.js": CALC_JS, "calc.d.ts": CALC_DTS, "calc.d.rx": "export class Engine(k: number): { run: (x: number) => number }\n", "main.rx": `import { Engine } from "./calc.js"\n${app(`  source n := 0\n  e = new Engine(3)\n  <div class="out">{n}<button class="run" onClick={() => { n := e.run(2) }}>run</button></div>`)}` }, steps: [{ click: ".run" }], want: /^6run$/ },
  { name: "io/class-instantiates/default-import", code: "IO_IN_REACTIVE", take: ["extend-instantiates"], files: { ...pkg("kit", CALC_JS, CALC_DTS), "main.rx": `import Index from "kit"\n${app(`  source q := "p"\n  source hits := ""\n  idx = new Index(["apple", "pear", "fig"])\n  <div class="out">{hits}<button class="find" onClick={() => { hits := idx.find(q).join(",") }}>find</button></div>`)}` }, steps: [{ click: ".find" }], want: /^apple,pearfind$/ },
  { name: "io/in-fn-body", code: "IO_IN_FN", take: ["import"], files: { ...pkg("kit", CALC_JS, CALC_DTS), "main.rx": `import { score } from "kit"\nfn twice(s: string) => score(s) * 2\n${app(`  source s := "ab"\n  x = twice(s)\n  <p class="out">{x}</p>`)}` }, want: /^8$/ },
  // ---- EFFECT_WRITES_OWN_SOURCE: a callback that writes the effect's input, which only the word `handler` says runs later
  { name: "handler/parameter", code: "EFFECT_WRITES_OWN_SOURCE", take: ["extend"], files: { ...pkg("kit", BUS_JS, BUS_DTS), "main.rx": LOOP(`listen(() => { open := false })`) }, steps: [{ click: ".fire" }], want: /shut/ },
  { name: "handler/options-field", code: "EFFECT_WRITES_OWN_SOURCE", take: ["extend"], files: { ...pkg("kit", BUS_JS, BUS_DTS), "main.rx": LOOP(`watch({ onFire: () => { open := false } })`) }, steps: [{ click: ".fire" }], want: /shut/ },
  { name: "handler/index-signature", code: "EFFECT_WRITES_OWN_SOURCE", take: ["extend"], files: { ...pkg("kit", BUS_JS, BUS_DTS), "main.rx": LOOP(`bind({ Escape: (e: string) => { open := false } })`) }, steps: [{ click: ".fire" }], want: /shut/ },
  { name: "handler/index-signature-own-row", code: "EFFECT_WRITES_OWN_SOURCE", take: ["member"], files: { ...pkg("kit", BUS_JS, BUS_DTS), "rx-types/kit.d.rx": "export fn fire(): void\nexport fn bind(map: { [key: string]: (e: string) => void }): () => void\n", "main.rx": LOOP(`bind({ Escape: (e: string) => { open := false } })`, `import { fire, bind } from "kit"`) }, steps: [{ click: ".fire" }], want: /shut/ },
  { name: "handler/class-constructor", code: "EFFECT_WRITES_OWN_SOURCE", take: ["extend"], files: { ...pkg("kit", BUS_JS, BUS_DTS), "main.rx": `import { fire, Watcher } from "kit"\n${app(`  source open := true\n  effect (open) {\n    if ($0) {\n      let w = new Watcher({ onFire: () => { open := false } })\n      return () => { w.stop() }\n    }\n  }\n  <div class="out">{open ? "open" : "shut"}<button class="fire" onClick={() => { fire() }}>fire</button></div>`)}` }, steps: [{ click: ".fire" }], want: /shut/ },
  { name: "handler/local-module-with-draft", code: "EFFECT_WRITES_OWN_SOURCE", take: ["member"], files: { "bus.js": BUS_JS, "bus.d.ts": BUS_DTS, "bus.d.rx": "export fn listen(cb: () => void): () => void\nexport fn fire(): void\n", "main.rx": LOOP(`listen(() => { open := false })`, `import { listen, fire } from "./bus.js"`) }, steps: [{ click: ".fire" }], want: /shut/ },
  { name: "handler/local-module-without-draft", code: "EFFECT_WRITES_OWN_SOURCE", take: ["command", "member"], files: { "bus.js": BUS_JS, "bus.d.ts": BUS_DTS, "main.rx": LOOP(`listen(() => { open := false })`, `import { listen, fire } from "./bus.js"`) }, steps: [{ click: ".fire" }], want: /shut/ },
  { name: "handler/package-without-types", code: "EFFECT_WRITES_OWN_SOURCE", take: ["command", "hand", "before"], files: { ...pkg("kit", BUS_JS), "main.rx": LOOP(`listen(() => { open := false })`, `import { listen, fire } from "kit"`) }, steps: [{ click: ".fire" }], want: /shut/ },
  // ---- REACTIVE_WRITE_IN_OWNED_SCOPE: a closure that writes, given where the component is made
  { name: "owned/parameter", code: "REACTIVE_WRITE_IN_OWNED_SCOPE", take: ["extend", "extend-replace"], files: { ...pkg("kit", BUS_JS, BUS_DTS), "main.rx": `import { listen, fire } from "kit"\n${app(`  source n := 0\n  off = listen(() => { n := n + 1 })\n  <div class="out">{n}<button class="fire" onClick={() => { fire() }}>fire</button></div>`)}` }, steps: [{ click: ".fire" }], want: /^1fire$/ },
  { name: "owned/options-field", code: "REACTIVE_WRITE_IN_OWNED_SCOPE", take: ["extend", "extend-replace"], files: { ...pkg("kit", BUS_JS, BUS_DTS), "main.rx": `import { watch, fire } from "kit"\n${app(`  source n := 0\n  off = watch({ onFire: () => { n := n + 1 } })\n  <div class="out">{n}<button class="fire" onClick={() => { fire() }}>fire</button></div>`)}` }, steps: [{ click: ".fire" }], want: /^1fire$/ },
  // R9-2 (2026-12-04, re-check 9's d07, d06): a class drafted by its place, whose row's parameter is the rest (`...args:
  // handler`, written as the row writes it: it was PARSE), and a list of callbacks (the parameter's word, `fns: handler`: it
  // printed `{ 0: handler }`, no row's text)
  { name: "owned/class-by-place", code: "REACTIVE_WRITE_IN_OWNED_SCOPE", take: ["extend", "extend-replace"], files: { ...pkg("kit", LATER_JS, LATER_DTS), "main.rx": `import { Debouncer } from "kit"\n${app(`  source applied := ""\n  d = new Debouncer((q: string) => { applied := q }, { wait: 20 })\n  <div class="out">{applied}<button class="go" onClick={() => { d.maybeExecute("x") }}>go</button></div>`)}` }, steps: [{ click: ".go", then: 300 }], want: /^xgo$/ },
  { name: "owned/class-by-place/instantiates", code: "REACTIVE_WRITE_IN_OWNED_SCOPE", take: ["extend-instantiates", "extend-replace"], files: { ...pkg("kit", LATER_JS, LATER_DTS), "main.rx": `import { Debouncer } from "kit"\n${app(`  source applied := ""\n  source runs := 0\n  d = new Debouncer((q: string) => { applied := q; runs := runs + 1 }, { wait: 20 })\n  <div class="out">{applied} {runs}<button class="go" onClick={() => { d.maybeExecute("x"); d.maybeExecute("y") }}>go</button></div>`)}` }, steps: [{ click: ".go", then: 300 }], want: /^y 1go$/ },
  { name: "owned/list-of-callbacks", code: "REACTIVE_WRITE_IN_OWNED_SCOPE", take: ["extend", "extend-replace"], files: { ...pkg("kit", LATER_JS, LATER_DTS), "main.rx": `import { keepAll, fire } from "kit"\n${app(`  source a := 0\n  source b := 0\n  off = keepAll([() => { a := a + 1 }, () => { b := b + 10 }])\n  <div class="out">{a} {b}<button class="fire" onClick={() => { fire() }}>fire</button></div>`)}` }, steps: [{ click: ".fire" }], want: /^1 10fire$/ },
  // R9-3 (2026-12-04, re-check 9's d06e8): an action called in an expression closure given to a JS fn — the parameter's
  // word (ACTION_CALLED_IN_OWNED_SCOPE printed nothing to write)
  { name: "action/closure-given", code: "ACTION_CALLED_IN_OWNED_SCOPE", take: ["extend", "extend-replace"], files: { ...pkg("kit", BUS_JS, BUS_DTS), "main.rx": `import { listen, fire } from "kit"\n${app(`  source n := 0\n  action bump() { n := n + 1 }\n  off = listen(() => bump())\n  <div class="out">{n}<button class="fire" onClick={() => { fire() }}>fire</button></div>`)}` }, steps: [{ click: ".fire" }], want: /^1fire$/ },
  // R9-3 (2026-12-04, re-check 9's d06): @solid-primitives/history's README, a closure that answers a closure that writes —
  // no row word says that of what a callback answers; the message prints the helper that makes it (the draft keeps the
  // list, `Many<Accessor<…>>`: the array form was TS2345)
  { name: "owned/accessor-answers-callback", code: "REACTIVE_WRITE_IN_OWNED_SCOPE", take: ["helper"], files: { "main.rx": `import { createUndoHistory } from "@solid-primitives/history"\n${app(`  source title := "a"\n  source color := "black"\n  history = createUndoHistory([\n    () => { let t = title; return () => { title := t } },\n    () => { let c = color; return () => { color := c } }\n  ])\n  <div class="out">{title} {color} {history.canUndo ? "undo" : "none"}<button class="t" onClick={() => { title := "b" }}>t</button><button class="c" onClick={() => { color := "teal" }}>c</button><button class="undo" onClick={() => { history.undo() }}>undo</button></div>`)}` }, steps: [{ click: ".t" }, { click: ".c" }, { click: ".undo" }, { click: ".undo" }], want: /^a black none/ },
  // ---- IMPORT_ROW_MISMATCH: `pure` at the import of a row that says io
  { name: "row-mismatch/local-module", code: "IMPORT_ROW_MISMATCH", take: ["row"], files: { "calc.js": CALC_JS, "calc.d.ts": CALC_DTS, "calc.d.rx": "export fn score(s: string): number\n", "main.rx": `import pure { score } from "./calc.js"\n${app(`  source s := "ab"\n  x = score(s)\n  <p class="out">{x}</p>`)}` }, want: /^4$/ },
  // ---- ALIASED_STATE (06 ST-2d, Simplify S1): a history, a restore and a local that keep another source's whole list, each
  // written with the copy the message prints (compiler/test/aliasing.mjs runs more in Chromium); an action's argument is a
  // copy at the call (06 AC-1j), and the action that keeps it is accepted as written
  { name: "aliased/history-and-restore", code: "ALIASED_STATE", take: ["copy", "copy"], files: { "main.rx": `type T = { id: number; done: boolean }\n${app(`  source todos: T[] := [{ id: 1, done: false }]\n  source past: T[][] := []\n  <div class="out">\n    <button class="keep" onClick={() => { past := p => [...p, todos]; todos[0].done := !todos[0].done }}>k</button>\n    <button class="undo" onClick={() => { if (past.length > 0) { todos := past[past.length - 1]; past := p => p.slice(0, -1) } }}>u</button>\n    <button class="poke" onClick={() => { todos[0].done := !todos[0].done }}>p</button>\n    <p>{todos.map(t => t.done ? "y" : "n").join(",")}|{past.map(p => p.map(t => t.done ? "y" : "n").join(",")).join("/")}</p>\n  </div>`)}` }, steps: [{ click: ".keep" }, { click: ".undo" }, { click: ".poke" }], want: /^kupy\|$/ },
  { name: "aliased/local-and-argument", code: "ALIASED_STATE", take: ["copy"], files: { "main.rx": app(`  source items: number[] := [1]\n  source past: number[][] := []\n  action keep(list: number[]) { past := p => [...p, list] }\n  <div class="out">\n    <button class="keep" onClick={() => keep(items)}>k</button>\n    <button class="roll" onClick={() => { let before = items; items := [...items, 2]; items := before }}>r</button>\n    <button class="poke" onClick={() => { items[0] := 9 }}>p</button>\n    <p>{items.join(",")}|{past.map(p => p.join(",")).join("/")}</p>\n  </div>`) }, steps: [{ click: ".keep" }, { click: ".roll" }, { click: ".poke" }], want: /^krp9\|1$/ },
  // ---- UNBOUND: `new` of what no import gives — the factory the message prints, then its own declaration
  // (2026-12-02, round D1: a class of the platform's is std's, by its own name — 10 SV-7f; made where an effect runs)
  { name: "unbound/new-of-a-global", code: "UNBOUND", take: ["std"], files: { ...STD, "main.rx": app(`  source n := 0\n  effect () { let seen = new Set(["a", "b", "a"]); n := seen.size }\n  <p class="out">{n}</p>`) }, want: /^2$/ },
];

export const TSCONFIG_TEXT = TSCONFIG;
/** The guide's programs are written without types on a parameter (`fn twice(x) => …`): TypeScript's `noImplicitAny` is off
 *  for them, which says nothing of what a paste does. */
export const TSCONFIG_GUIDE = TSCONFIG.replace('"noImplicitAny": true', '"noImplicitAny": false');

/** The codes that print a spelling and have no case here yet, each with why: what is left of the property to show. */
export const OPEN = new Map([
  ["PENDING_NEVER", "the statement it prints (`affects x`) goes where the message says in words — the first statement of the action it names, with its line: compiler/test/callbacks.mjs pastes it there and runs it in both builds"],
  ["TWO_ASYNC_WRITERS", "the one action it prints takes what tells the two places apart, which is the program's (an argument, which value): `action loadX(which: string) { … }` is a form, and compiler/test/async-writers.mjs writes and runs it"],
  ["ROW_NARROWER_THAN_INFERRED", "the row's words a value has (`pending`, `fails(E)`) are said one a message, and which the program means to discharge where it is read is its own"],
  ["UNGUARDED_SNAPSHOT", "a value that has none yet on its first load is shown under a `loading` region the program's view places: the message says which, in words"],
  ["ARGUMENT_COUNT", "a mistake the checker refuses, whose fix is the program's intent (which name, which value, which region): the message says what to change in words, and no one spelling is the fix"],
  ["ASYNC_OUTSIDE_LOADING_BOUNDARY", "its guide program is two modules; a case is still to write: the `loading` region it prints is placed by the view's own structure"],
  ["ASYNC_STORE_SETTER", "a mistake the checker refuses, whose fix is the program's intent (which name, which value, which region): the message says what to change in words, and no one spelling is the fix"],
  ["ASYNC_WATERFALL", "no guide program; the `let [a, b] = await all([…])` it prints needs a case of two loads"],
  ["CLIENT_IN_SERVER", "a server/client split (12 SF-5) the guide shows across modules; a case is still to write"],
  ["CLIENT_NOT_AWAITED", "as CLIENT_IN_SERVER"],
  ["CLIENT_QUESTION_UNHELD", "as CLIENT_IN_SERVER"],
  ["COMPONENT_AS_VALUE", "a mistake the checker refuses, whose fix is the program's intent (which name, which value, which region): the message says what to change in words, and no one spelling is the fix"],
  ["CONTENT_MODEL", "the browser's HTML parser's rule: the message says which element moves, in words"],
  ["CONTEXT_NOT_FOUND", "a mistake the checker refuses, whose fix is the program's intent (which name, which value, which region): the message says what to change in words, and no one spelling is the fix (where the provision goes)"],
  ["CYCLE", "a mistake the checker refuses, whose fix is the program's intent (which name, which value, which region): the message says what to change in words, and no one spelling is the fix"],
  ["DEAD_TYPED_BOUNDARY", "a mistake the checker refuses, whose fix is the program's intent (which name, which value, which region): the message says what to change in words, and no one spelling is the fix"],
  ["DECLARATION_MISMATCH", "rx-tsc: TypeScript's reason for a row the module's types do not hold — the row is the person's to correct; TypeScript names the part"],
  ["DECLARATION_VERSION", "rx-tsc: the pin and the installed version disagree — re-run the command it prints (`rx-declare`), which a case of two installs would show"],
  ["DISPOSER_DROPPED", "a mistake the checker refuses, whose fix is the program's intent (which name, which value, which region): the message says what to change in words, and no one spelling is the fix"],
  ["DRAFT_ESCAPES", "a mistake the checker refuses, whose fix is the program's intent (which name, which value, which region): the message says what to change in words, and no one spelling is the fix"],
  ["DRAFT_WRITE_OUTSIDE_DRAFT", "a mistake the checker refuses, whose fix is the program's intent (which name, which value, which region): the message says what to change in words, and no one spelling is the fix"],
  ["DUPLICATE_DECLARATION", "a mistake the checker refuses, whose fix is the program's intent (which name, which value, which region): the message says what to change in words, and no one spelling is the fix"],
  ["DUPLICATE_KEY", "a mistake the checker refuses, whose fix is the program's intent (which name, which value, which region): the message says what to change in words, and no one spelling is the fix"],
  ["DUPLICATE_WIRE_ID", "server wire ids (SV-5): multi-module, a case is still to write"],
  ["EFFECT_RELAY_TEAR", "a mistake the checker refuses, whose fix is the program's intent (which name, which value, which region): the message says what to change in words, and no one spelling is the fix (state derived through an apply)"],
  ["ENTRY_NAMED_IMPORT", "rx-tsc, a host's entry: a case of a router's host is still to write"],
  ["GUESS_AFTER_AWAIT", "a case is still to write (the guess moved before the `await` it prints)"],
  ["GUESS_ON_DEFERRED", "a mistake the checker refuses, whose fix is the program's intent (which name, which value, which region): the message says what to change in words, and no one spelling is the fix"],
  ["GUESS_WHILE_LOADING", "the `disabled={pending? x}` it prints needs the element the program means; a case is still to write"],
  ["HOST_VIEW_STALE", "rx-tsc, a host declaration out of date: the command it prints (`rx-declare --host --sync`) is the way through; a case of a router's tree is still to write"],
  ["INVALID_AFFECTS_TARGET", "a mistake the checker refuses, whose fix is the program's intent (which name, which value, which region): the message says what to change in words, and no one spelling is the fix"],
  ["INVALID_REFRESH_TARGET", "a mistake the checker refuses, whose fix is the program's intent (which name, which value, which region): the message says what to change in words, and no one spelling is the fix"],
  ["MISSING_AWAIT", "a mistake the checker refuses, whose fix is the program's intent (which name, which value, which region): the message says what to change in words, and no one spelling is the fix"],
  ["MODULE_CYCLE", "a mistake the checker refuses, whose fix is the program's intent (which name, which value, which region): the message says what to change in words, and no one spelling is the fix"],
  ["MODULE_NOT_FOUND", "a mistake the checker refuses, whose fix is the program's intent (which name, which value, which region): the message says what to change in words, and no one spelling is the fix (which file)"],
  ["NESTED_NOT_RENDERED", "a factory's placement word (MO-11i) on a library's component; a case of a JS factory is still to write"],
  ["NOT_AN_ERROR_CLASS", "the guide's program reads a value that fails with Error under a boundary typed `Missing`: declaring Missing (the spelling printed) leaves UNHANDLED_FAILURE, which the program's own intent settles"],
  ["NOT_A_CONTEXT", "a mistake the checker refuses, whose fix is the program's intent (which name, which value, which region): the message says what to change in words, and no one spelling is the fix"],
  ["NOT_EXPORTED", "a name the declaration lacks: the row to add is the person's (what the export is)"],
  ["PRE_OF_NON_REACTIVE", "a mistake the checker refuses, whose fix is the program's intent (which name, which value, which region): the message says what to change in words, and no one spelling is the fix"],
  ["PROBE_BESIDE_HELD_READ", "a mistake the checker refuses, whose fix is the program's intent (which name, which value, which region): the message says what to change in words, and no one spelling is the fix"],
  ["REF_PART_CALLED", "its guide program is two modules; a case is still to write"],
  ["REGION_ESCAPE", "a mistake the checker refuses, whose fix is the program's intent (which name, which value, which region): the message says what to change in words, and no one spelling is the fix"],
  ["RESULT_AS_VALUE", "a mistake the checker refuses, whose fix is the program's intent (which name, which value, which region): the message says what to change in words, and no one spelling is the fix (which field is meant)"],
  ["SERVER_CAPTURE", "a mistake the checker refuses, whose fix is the program's intent (which name, which value, which region): the message says what to change in words, and no one spelling is the fix"],
  ["SERVER_ONLY", "as CLIENT_IN_SERVER"],
  ["SERVER_WRITE", "a mistake the checker refuses, whose fix is the program's intent (which name, which value, which region): the message says what to change in words, and no one spelling is the fix"],
  ["SETTLED_CLEANUP_UNOWNED", "a mistake the checker refuses, whose fix is the program's intent (which name, which value, which region): the message says what to change in words, and no one spelling is the fix"],
  ["SHADOWED_IMPORT", "its guide program is two modules; the `import { x as … }` it prints needs the new name, the person's"],
  ["SNAPSHOT_IN_EFFECT", "advice, not a refusal: nothing is refused to paste over"],
  ["UNSEEN_WRITE", "advice, not a refusal: nothing is refused to paste over (compiler/test/told.mjs pastes the `onFlush` spelling and holds it silent)"],
  ["SOURCE_CONTEXT", "the provision written as actions is the program's design: the message prints its shape"],
  ["STALE_CAPTURE", "a mistake the checker refuses, whose fix is the program's intent (which name, which value, which region): the message says what to change in words, and no one spelling is the fix (which plain argument the action takes)"],
  ["STYLE_PLACEMENT", "a mistake the checker refuses, whose fix is the program's intent (which name, which value, which region): the message says what to change in words, and no one spelling is the fix"],
  ["STYLE_SCOPE", "a mistake the checker refuses, whose fix is the program's intent (which name, which value, which region): the message says what to change in words, and no one spelling is the fix"],
  ["UNVERIFIED_ROW", "rx-tsc --rx-strict: the command it prints (`rx-verify --record`) runs the package; a case is still to write"],
  ["VIEW_FN_EXPECTED", "its guide program is two modules; a case is still to write"],
  ["VIEW_FN_MISPLACED", "a mistake the checker refuses, whose fix is the program's intent (which name, which value, which region): the message says what to change in words, and no one spelling is the fix"],
  ["VIEW_NOT_SHOWN", "a mistake the checker refuses, whose fix is the program's intent (which name, which value, which region): the message says what to change in words, and no one spelling is the fix"],
  ["WIRE_VALUE", "a mistake the checker refuses, whose fix is the program's intent (which name, which value, which region): the message says what to change in words, and no one spelling is the fix"],
]);

// ---------------------------------------------------------------- the respellings: guide/diagnostics.md's `before` programs
// Each code's first `rx before` block of the guide (`k`: which of them, counted over the guide), refused with its code,
// pasted by what the message prints: `paste(m, src, t)` answers the module's new text from the message (`m.msg`, `m.line`)
// and its backticked spellings `t`, and throws where the spelling it is to paste is not printed.
const API_JS = `export const fetchIssue = async (id) => ({ title: "t" + id })\nexport const postRename = async (id, t) => {}\nexport const post = async (x) => "ok"\nexport const load = async (n) => n\nexport const fetchUser = async (id) => "u" + id\nexport const checkout = async () => 1\nexport const fetchDone = async () => ""\nexport const postMove = async () => ""\nexport const fetchData = async (id) => id\n`;
const API_ROWS = `export pure fn fetchIssue(id: number): Promise<{ title: string }>\nexport fn postRename(id: number, t: string): Promise<void>\nexport fn post(x?: string): Promise<string>\nexport pure fn load(n: number): Promise<number>\nexport pure fn fetchUser(id: number): Promise<string>\nexport fn checkout(): Promise<number>\nexport pure fn fetchDone(): Promise<string>\nexport fn postMove(): Promise<string>\nexport pure fn fetchData(id: number): Promise<number>\n`;
const API = { "api.js": API_JS, "api.d.rx": API_ROWS };
const need = (t, re, what) => { const x = t.find(y => re.test(y)); if (!x) throw new Error(`no ${what} in its backticks`); return x; };
const at = (src, line, f) => src.split("\n").map((l, i) => i === line - 1 ? f(l) : l).join("\n");
const sub1 = (src, from, to) => { if (!src.includes(from)) throw new Error(`the program has no ${JSON.stringify(from)}`); return src.replace(from, to); };
export const GUIDE = [
  // ---- habits from JavaScript, React and Solid (PARSE and its kinds)
  { k: 0, code: "PARSE", paste: (m, s, t) => { need(t, /^\{errored … \{ … \}\}$/, "`{errored … { … }}`"); return s.replace(/^(\s*)(errored fallback\(e\) \{[^\n]*\} \{\n[\s\S]*?\n\1\})/m, "$1{$2}"); } },
  { k: 1, code: "JS_LOCAL", paste: (m, s, t) => { const tpl = need(t, /^x = …$/, "`x = …`"); return at(s, m.line, l => l.replace(/\b(?:const|let) ([\w$]+) = /, (_, n) => tpl.replace("x", n).replace(" …", " "))); } },
  { k: 2, code: "JS_FUNCTION", paste: (m, s, t) => { need(t, /^fn f\(x\) => …$/, "`fn f(x) => …`"); return s.replace(/^function ([\w$]+)\(([^)]*)\) \{ return (.*) \}$/m, "fn $1($2) => $3"); } },
  { k: 3, code: "JS_RETURN", paste: (m, s) => { if (!/a component has no `return`/.test(m.msg)) throw new Error("no word of what to write"); return s.replace(/^(\s*)return /m, "$1"); } },
  { k: 4, code: "JS_API", paste: (m, s, t) => { const tpl = need(t, /^source x := …$/, "`source x := …`"); const [, n, set, init] = /\[([\w$]+), ([\w$]+)\] = createSignal\(([^)]*)\)/.exec(s); return s.replace(/\[[\w$]+, [\w$]+\] = createSignal\([^)]*\)/, tpl.replace("x", n).replace("…", init)).replace(new RegExp(`${set}\\(([^()]*)\\)`, "g"), `${n} := $1`); } },
  { k: 5, code: "MARKUP_AS_EXPRESSION", paste: (m, s, t) => { need(t, /^\{for x in xs \{ <li\/> \}\}$/, "`{for x in xs { … }}`"); return s.replace(/\{([\w$]+)\.map\(\(([\w$]+)\) => (<[\s\S]*?>)\)\}/, "{for $2 in $1 { $3 }}"); } },
  { k: 6, code: "MARKUP_AS_EXPRESSION", paste: (m, s, t) => { need(t, /^\{if c \{ <b\/> \} else \{ <i\/> \}\}$/, "`{if c { … } else { … }}`"); return s.replace(/\{([\w$]+) \? (<b>.*?<\/b>) : (<i>.*?<\/i>)\}/, "{if $1 { $2 } else { $3 }}"); } },
  { k: 7, code: "TEXT_AT_TOP", paste: (m, s, t) => { need(t, /^<>.*<\/>$/, "`<>… </>`"); return at(s, m.line, l => l.replace(/^(\s*)(.*)$/, "$1<>$2</>")); } },
  { k: 8, code: "CALL_AT_TOP", paste: (m, s, t) => { need(t, /^effect \(x\) \{ … \}$/, "`effect (x) { … }`"); return s.replace(/onSettled\(\(\) => \{ (.*) \}\)/, "effect () { $1 }"); } },
  { k: 9, code: "TYPE_AS_NAME", paste: (m, s, t) => { const n = /^([\w$]+) = …$/.exec(need(t, /^[\w$]+ = …$/, "`name = …`"))[1]; return s.replace(/^(\s*)type = /m, `$1${n} = `).replace(/\{type\}/g, `{${n}}`); } },
  { k: 10, code: "ASSIGNMENT", paste: (m, s, t) => sub1(s, "n += 1", need(t, /^n := n \+ 1$/, "`n := n + 1`")) },
  { k: 11, code: "REACTIVE_WRITE_IN_OWNED_SCOPE", paste: (m, s, t) => { need(t, /^\(\) => \{ [\w$]+ := … \}$/, "`() => { x := … }`"); return s.replace(/\(\) => ([\w$]+ := [^}]*?)\}>/, "() => { $1 }}>"); } },
  { k: 12, code: "REACTIVE_WRITE_IN_OWNED_SCOPE", paste: (m, s, t) => { const head = need(t, /^action [\w$]+\(.*\) \{ … \}$/, "`action …(…) { … }`"), name = /^action ([\w$]+)/.exec(head)[1]; return s.replace(/^(\s*)([\w$]+) = \(\) => \{ (.*) \}$/m, (_, sp, bind, body) => `${sp}${head.replace("{ … }", `{ ${body} }`)}\n${sp}${bind} = ${name}`); } },   // (declared in the component, and its name written where the closure was)
  // ---- writes and their readers
  { k: 16, code: "MUTATION_IN_PLACE", paste: (m, s, t) => { const tpl = need(t, /^[\w$]+ := v => \[\.\.\.v, x\]$/, "`xs := v => [...v, x]`"); const [, xs, x] = /([\w$]+)\.push\(([^()]*)\)/.exec(s); return s.replace(`${xs}.push(${x})`, tpl.replace(/^[\w$]+/, xs).replace(/, x\]$/, `, ${x}]`)); } },
  { k: 18, code: "MUTATION_IN_PLACE", paste: (m, s, t) => { need(t, /\.toSorted\(…\)$/, "`….toSorted(…)`"); return s.replace(".sort()", ".toSorted()"); } },
  { k: 21, code: "STALE_OWN_READ", paste: (m, s, t) => { need(t, /^let v = …; [\w$]+ := v$/, "`let v = …; x := v`"); return s.replace(/count := (count \+ 1); seen := count/, "let v = $1; count := v; seen := v"); } },
  { k: 22, code: "STALE_WRITE_BACK", files: API, paste: (m, s, t) => { need(t, /^[\w$]+ := v => …$/, "`x := v => …`"); return s.replace("log := before + x", "log := v => v + x"); } },
  // 06 AC-1m (round D1): an action's call after the closure's \`await\` — the closure's steps as the action it prints, the closure its call
  { k: 23, code: "AWAIT_THEN_CALL", files: { "api.js": "export const search = async (q) => q\n", "api.d.rx": "export fn search(q: string): Promise<string>\n" }, paste: (m, s, t) => { const act = need(t, /^action handle\(e\) \{.*\}$/, "`action handle(e) { … }`"), call = need(t, /^\(e\) => handle\(e\)$/, "`(e) => handle(e)`"); const body = act.slice(act.indexOf(") ") + 2); return s.split("\n").map(l => l.includes(body) ? `  ${act}\n${l.replace(`(e) => ${body}`, call)}` : l).join("\n"); } },
  { k: 25, code: "LATE_CALLBACK_WRITE", files: { "api.js": "export const load = async (w) => w\n", "api.d.ts": "export declare const load: (which: string) => Promise<string>\n" }, paste: (m, s) => { const x = /write `([^`]*)` in place of `([^`]*)`/.exec(m.msg); if (!x) throw new Error("no `write … in place of …`"); return s.replace(x[2], x[1]); } },   // re-check 15's F-A
  { k: 26, code: "STALE_NEXT_READ", files: API, paste: (m, s, t) => { const l = need(t, /^latest [\w$]+$/, "`latest x`"); return s.replace("let n = seq + 1", `let n = ${l} + 1`); } },
  { k: 27, code: "STALE_NEXT_READ", files: API, paste: (m, s, t) => sub1(s, "likes := likes + 1", need(t, /^likes := v => v \+ 1$/, "`likes := v => v + 1`")) },   // round C1, N13-4: after an \`await\`, the functional write printed from the write
  { k: 30, code: "SNAPSHOT_INITIALIZER", paste: (m, s, t) => { const x = need(t, /^source [\w$]+ := peek\(.*\)$/, "`source x := peek(…)`"); return at(s, m.line, l => l.replace(/source [\w$]+ := .*$/, x)); } },
  { k: 31, code: "SNAPSHOT_ARGUMENT", paste: (m, s, t) => { need(t, /^ref$/, "`ref`"); const p = /parameter ([\w$]+)/.exec(m.msg)[1]; return s.replace(new RegExp(`fn watch\\(${p}\\)`), `fn watch(ref ${p})`); } },
  { k: 32, code: "SNAPSHOT_KEPT", paste: (m, s, t) => { need(t, /^source [\w$]+ := peek [\w$]+$/, "`source x := peek n`"); return s.replace(/^(\s*)([\w$]+) = peek ([\w$]+)$/m, "$1source $2 := peek $3"); } },
  { k: 37, code: "HELD_WRITE", files: API, paste: (m, s, t) => { need(t, /^guess [\w$]+ := …$/, "`guess x := …`"); return s.replace('status := "saving"', 'guess status := "saving"'); } },
  { k: 38, code: "AWAIT_IN_EXPRESSION", files: API, paste: (m, s, t) => { need(t, /^let v = await [\w$]+\(…\)$/, "`let v = await f(…)`"); return s.replace("try { status := `got ${await checkout()}` } catch {}", "try { let v = await checkout(); status := `got ${v}` } catch {}"); } },
  { k: 39, code: "AWAIT_IN_EXPRESSION", files: API, paste: (m, s, t) => { const x = need(t, /^source x = …$/, "`source x = …`"); return s.replace(/source ([\w$]+) := await/, `${x.replace("x", "$1").replace(" …", "")} await`); } },
  { k: 40, code: "GUESS_OUTSIDE_HOLD", paste: (m, s, t) => { if (/if this is [\w$]+'s new value, write it/.test(m.msg)) { const w = need(t, /^[\w$]+ := …$/, "`x := …`"); return s.replace(/guess ([\w$]+) := /, `${w.replace(" …", " ")}`); } const a = need(t, /^action [\w$]+\(v\) \{ guess … \}$/, "`action …(v) { guess … }`"), name = /^action ([\w$]+)/.exec(a)[1]; return s.replace(/^(\s*)effect \(draft\) \{ guess saved := \$0 \}$/m, `$1${a.replace("guess …", "guess saved := v")}\n$1effect (draft) { ${name}($0) }`); } },
  { k: 44, code: "HOOK_CALLBACK", paste: (m, s, t) => { need(t, /^onFlush\(\(\) => \{ … \}\)$/, "`onFlush(() => { … })`"); return s.replace("onFlush(open)", "onFlush(() => { log(open) })"); } },
  { k: 46, code: "UNTIL_PREDICATE", paste: (m, s, t) => { need(t, /^until\(\(\) => e\)$/, "`until(() => e)`"); return s.replace(/until\(([\w$]+)\)/, "until(() => $1)"); } },
  // ---- failures
  { k: 54, code: "UNHANDLED_FAILURE", files: API, paste: (m, s) => { const x = /write `([^`]*)` in place of `([^`]*)`/.exec(m.msg); if (!x) throw new Error("no `write … in place of …`"); return sub1(s, x[2], x[1]); } },   // (re-check 15's c05: the reader wrapped as printed)
  { k: 56, code: "UNCAUGHT_ACTION_FAILURE", files: API, paste: (m, s, t) => { need(t, /^try \{ … \} catch \(e\) \{ … \}$/, "`try { … } catch (e) { … }`"); return s.replace(/let r = await post\(\)\n(\s*)saved := r/, "try { let r = await post(); saved := r } catch (e) { saved := e.message }"); } },
  { k: 57, open: "the guide's program reads a value that fails with Error under a boundary typed `Missing`: declaring Missing (the spelling printed) leaves UNHANDLED_FAILURE, which the program's own intent settles", code: "NOT_AN_ERROR_CLASS", files: API, paste: (m, s, t) => { const e = need(t, /^error [\w$]+\(…\)$/, "`error X(…)`"); return `${e.replace("(…)", "")}\n${s}`; } },
  { k: 28, code: "ACTION_ANSWER_HELD", files: API, paste: (m, s, t) => { const w = need(t, /^: [\w$]+$/, "`: T`"); if (!/leave the result out/.test(m.msg)) throw new Error("no word of what to write"); return s.replace(`add(t: string)${w} {`, "add(t: string) {").replace(/\n\s*return 1\n/, "\n"); } },
  { k: 55, code: "CATCH_NOT_ON_AWAIT", files: API, paste: (m, s, t) => { need(t, /^errored fallback\(e\) \{ … \} \{ … \}$/, "`errored fallback(e) { … } { … }`"); return s.replace(/^(\s*)<p>\{user catch \(e\) => "unknown"\}<\/p>$/m, "$1{errored fallback(e) { <p>unknown</p> } { <p>{user}</p> }}"); } },
  { k: 58, open: "the words a value has (`pending`, `fails(E)`) are said one a message, and which the program means to discharge where it is read is its own", code: "ROW_NARROWER_THAN_INFERRED", files: API, paste: (m, s, t) => { const w = /its value is also `(\w+)`/.exec(m.msg)?.[1]; if (!w) throw new Error("no word it is also"); return s.replace("user: lane string", `user: ${w} lane string`); } },
  { k: 59, open: "a value that has none yet on its first load is shown under a `loading` region the view places: the message says which, in words", code: "UNGUARDED_SNAPSHOT", files: API, paste: (m, s, t) => { need(t, /^try \{ … \} catch \(e\) \{ … \}$/, "`try { … } catch (e) { … }`"); return s.replace("onClick={() => { log(user) }}", "onClick={() => { try { log(user) } catch (e) { log(e) } }}"); } },
  { k: 62, code: "LOADING_ON_OUTSIDE_HOLD", files: API, paste: (m, s, t) => { const l = need(t, /^latest [\w$]+$/, "`latest x`"); return s.replace("{loading fallback { <p>spinner</p> } { <p>{data}</p> }}", `{loading fallback { <p>spinner</p> } { <p>{${l}}</p> }}`); } },
  { k: 63, code: "UNBOUND", paste: (m, s, t) => { need(t, /^\{ \.\.\.a, \.\.\.b \}$/, "`{ ...a, ...b }`"); return s.replace(/Object\.assign\((.+?), (\{[^{}]*\})\)/, "{ ...$1, ...$2 }"); } },
  // ---- names, components, contexts
  { k: 66, code: "UNBOUND", paste: (m, s, t) => { need(t, /^component [\w$]+\(props: \{ … \}\)$/, "`component X(props: { … })`"); return s.replace("component Lane()", "component Lane(props: { col: string })"); } },
  { k: 71, code: "INSTANTIATION_NOT_BOUND", paste: (m, s, t) => { need(t, /^x = [\w$]+\(…\)$/, "`x = f(…)`"); return s.replace(/^(\s*)<p>\{counter\(n\)\}<\/p>$/m, "$1c = counter(n)\n$1<p>{c}</p>"); } },
  { k: 73, code: "UNSTABLE_LIST_IDENTITY", paste: (m, s, t) => { need(t, /^x key id = …$/, "`x key id = …`"); return s.replace(/^(\s*)view = map/m, "$1view key id = map"); } },
  { k: 78, code: "CONTEXT_AS_VALUE", paste: (m, s, t) => { const u = need(t, /^use [\w$]+$/, "`use x`"); return s.replace("<b>{theme}</b>", `<b>{${u}}</b>`); } },
  { k: 79, code: "GENERIC_CONTEXT", paste: (m, s, t) => { const c = need(t, /^context [\w$]+: \(/, "`context …: (…) => …`"); return s.replace(/^context row: .*$/m, c); } },
  { k: 83, code: "FN_SHOWN", paste: (m, s, t) => { need(t, /^\{[\w$]+\(…\)\}$/, "`{f(…)}`"); return s.replace("<p>{total}</p>", "<p>{total(xs)}</p>"); } },
  { k: 84, code: "TOP_LEVEL_MARKUP", paste: (m, s, t) => { need(t, /^export default component App\(\) \{ … \}$/, "`export default component App() { … }`"); return `export default component App() {\n${s.trim().split("\n").map(l => `  ${l}`).join("\n")}\n}\n`; } },
  // re-check 14's F3: Solid's accessor form at a \`ref\` parameter (TanStack's \`useQuery(() => ({ … }))\`), the record printed
  // 06 ST-2d (Simplify S1): the history's keep, written with the copy the message prints
  { k: 103, code: "ALIASED_STATE", paste: (m, s) => { const x = /write `([^`]+)` in place of `([^`]+)` \(line \d+\)/.exec(m.msg); if (!x) throw new Error("no `… in place of …` printed"); return sub1(s, x[2], x[1]); } },
  { k: 104, code: "REF_GIVEN_ACCESSOR", files: { "api.js": "export const fetchTodo = async (id) => \"todo \" + id\n", "query.js": "export const useQuery = (o) => ({ get data() { return o().queryKey.join(\":\") } })\n" }, paste: (m, s, t) => { const r = need(t, /^useQuery\(\{ .* \}\)$/, "`useQuery({ … })`"); return s.replace(/useQuery\(\(\) => \(\{ .* \}\)\)/, r); } },
];
