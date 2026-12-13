// 02 W-1a, MO-10i (re-check 10's D, 2026-12-05): a value of the program's state reaches JavaScript as a plain value, by
// every way it can get there — not only the ways a review found. Re-check 10's R10-2: `k = new Keeper(peek(items))` under
// `instantiates` handed the library the store itself, and what the library pushed into it later was dropped in production
// (each earlier round had found one way: a call, a method, a list written around a source, a JS fn reached as a value…).
// Here every way is a family, and each is given the three values a review uses: `peek(items)` (the source's value),
// `sorted` (an equation over it, whose rows are the store's) and `{ rows: items }` (a record written around it):
//   call `probe(V)` · new `new Probe(V)` · method `box.probe(V)` · field `probe({ data: V })` · list element `probe([V])`
//   · spread `probe(...V)` · a `.rx` context's value given to a call · instantiates, a fn's and a class's, where the
//   component is made (`k = keepFn(V)`, `k = new Keeper(V)`) — and the library's later push into what it kept.
// In both of Solid's builds JavaScript is given a plain value (`structuredClone` of it succeeds: a store's proxy is not
// one); a change it makes in place is, in a development build, the guard's error naming the callee ("… changed what it
// was given"), and in production the source is as it was.
// Two ways are a reader, not a value, and stay what Solid gives (decided 2026-12-05, spec/02 W-1a *By origin*): a prop of a
// JavaScript component (and so a library provider's `value`) and what a `.rx` closure answers when JavaScript calls it.
// A component reads its props where it renders them and again when they change, and a fresh copy at each read would
// break what compares identity and give up per-key tracking; here the case asserts what plain Solid does with the same
// store: the live value, and a change in place Solid's own STORE_WRITE_OUTSIDE_SETTER in development, dropped in production.
// R10 (lending, step 1, 2026-12-01): what JavaScript is handed is a copy of its own, so in production a change it makes
// in place is in its copy — the store's data, read by the next thing that reads it raw (a lend, a clone, a save), is
// what the view shows. On eef62e69 the helper was handed the store's own objects there, and the change landed in them,
// unseen: the last section holds the reviews' four programs to it.
// LEND_TOOLS=<a checkout> runs another checkout's compiler and runtime (its bench/harness.mjs and workspace) over the same
// programs: the positive control (9330f456 fails the instantiates family; eef62e69 fails R10's production half).
// Needs what bench/run.mjs needs.   node compiler/test/lending.mjs
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const TOOLS = process.env.LEND_TOOLS ? path.resolve(process.env.LEND_TOOLS) : path.resolve(here, "../..");
const { ws, workspace, both, Runner } = await import(pathToFileURL(path.join(TOOLS, "bench/harness.mjs")).href);
if (!process.env.LEND_TOOLS) workspace();
const dir = path.join(ws, "lending"); rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
writeFileSync(path.join(dir, "lib.d.rx"), [
  "export fn probe(...xs: any[]): string",
  "export fn grow(x: any): void",
  "export class Probe(x: any): { said: string }",
  "export class Grow(x: any): { said: string }",
  "export pure fn makeBox(): { probe: (x: any) => string; grow: (x: any) => void }",
  "export fn keepFn(x: any): { said: string; add: () => number } instantiates",
  "export class Keeper(x: any): { said: string; add: () => number } instantiates",
  "export fn growFn(x: any): { said: string } instantiates",
  "export class Growing(x: any): { said: string } instantiates",
  "export fn ask(get: () => any): string",
  "export fn askGrow(get: () => any): string",
  "export component Show(props: { value: any })",
  "export component GrowShow(props: { value: any })",
  "export context lib",
  "export component LibProvider(props: { value: any; children?: View }) provides(lib)",
  "export component Reader() uses(lib)",
  "export fn addTo(o: { list: string[] }): void",
  "export fn reverseIt(xs: string[]): number",
  "export fn tagRow(r: { tags: string[] }): number",
  "export fn shape(x: any): string",
  "",
].join("\n"));
writeFileSync(path.join(dir, "lib.js"), `
import { createContext, useContext, untrack } from "solid-js";
// "ok" where every value is plain (structuredClone clones it), else the error's name (a store's proxy: DataCloneError)
export const probe = (...xs) => { try { structuredClone(xs); return "ok"; } catch (e) { return e.name; } };
// a change in place of the first list it finds: a row's field, and a push
const rows = x => { if (Array.isArray(x) && x.length && x[0] && typeof x[0] === "object" && !Array.isArray(x[0]) && "n" in x[0]) return x; if (x && typeof x === "object") for (const v of Object.values(x)) { const f = rows(v); if (f) return f; } return undefined; };
const first = x => rows(x) ?? x;
export const grow = x => { const a = first(x); if (a?.[0] && typeof a[0] === "object") a[0].n = 99; a?.push?.({ n: 7 }); };
export class Probe { constructor(x) { this.said = probe(x); } }
export class Grow { constructor(x) { grow(x); this.said = "grown"; } }
export const makeBox = () => ({ probe: x => probe(x), grow: x => grow(x) });
// what a library keeps of what it is given, and grows later (Fuse's \`add\`)
export const keepFn = x => { const kept = first(x); return { said: probe(x), add: () => (kept.push({ n: 5 }), kept.length) }; };
export class Keeper { constructor(x) { this.kept = first(x); this.said = probe(x); } add() { this.kept.push({ n: 5 }); return this.kept.length; } }
export const growFn = x => { grow(x); return { said: "grown" }; };
export class Growing { constructor(x) { grow(x); this.said = "grown"; } }
export const ask = get => probe(get());
export const askGrow = get => { grow(get()); return "grown"; };
const box = (cls, text) => { const el = document.createElement("i"); el.className = cls; el.textContent = text; return el; };
export const Show = props => box("pv", probe(untrack(() => props.value)));
export const GrowShow = props => { grow(untrack(() => props.value)); return box("pv", "grown"); };
const Lib = createContext();
export const lib = Lib;
export const LibProvider = props => Lib({ get value() { return props.value; }, get children() { return props.children; } });
export const Reader = () => box("cv", probe(useContext(Lib)));
// R10: helpers that change what they are given, and what the next lend holds
export const addTo = o => { o.list.push("x"); };
export const reverseIt = xs => { xs.reverse(); return xs.length; };
export const tagRow = r => { r.tags.push("x"); return r.tags.length; };
export const shape = x => JSON.stringify(x);
`);
let pass = 0, fail = 0;
const results = [];
const check = (name, ok, got) => { ok ? pass++ : fail++; results.push({ name, ok }); console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n    ${String(typeof got === "string" ? got : JSON.stringify(got)).slice(0, 900)}`}`); return ok; };
const head = 'import { probe, grow, Probe, Grow, makeBox, keepFn, Keeper, growFn, Growing, ask, askGrow, Show, GrowShow, LibProvider, Reader, addTo, reverseIt, tagRow, shape } from "./lib.js"\n';
let seq = 0;
const file = src => { const f = path.join(dir, `l${++seq}.rx`); writeFileSync(f, head + src); return f; };
const show = r => `crate: ${r.crate.diagnostics.map(d => `${d.code}@${d.line}`).join(",") || "accepted"} / ref: ${r.ref.diagnostics.map(d => `${d.code}@${d.line}`).join(",") || "accepted"}`;
const accepted = (name, src) => { const f = file(src); const r = both(f); const ok = r.agree && !r.crate.diagnostics.length && !r.ref.diagnostics.length; if (!ok) check(`accepted: ${name}`, false, `${show(r)} ${r.crate.diagnostics.map(d => d.message).join(" | ").slice(0, 500)}`); return ok ? path.basename(f) : null; };
const sleep = ms => new Promise(res => setTimeout(res, ms));
const STATE = `  source items: { n: number }[] := [{ n: 3 }, { n: 1 }]\n  sorted = items.toSorted((a, b) => a.n - b.n)\n`;
const VALUES = { peek: "peek(items)", equation: "sorted", record: "{ rows: items }" };
const VIEW = `<p class="v">{items.map((i) => i.n).join(",")}</p>`;
const GUARD = /changed what it was given/, STORE_WARN = /STORE_WRITE_OUTSIDE_SETTER/;

// ---------------------------------------------------------------- what a handler hands JavaScript, now
// each way: [id, what is read, what changes it] (`V` the value; a spread is of a list)
const NOW = [
  ["call", "probe(V)", "grow(V)"],
  ["new", "new Probe(V).said", "new Grow(V)"],
  ["method", "box.probe(V)", "box.grow(V)"],
  ["field", "probe({ data: V })", "grow({ data: V })"],
  ["list", "probe([V])", "grow([V])"],
  ["spread", "probe(...V)", null],
  ["context", "probe(c)", "grow(c)"],
];
{
  const kid = `component Kid() {\n  c = use given\n  source out := ""\n  <span>${NOW.flatMap(([id, read, change]) => [`<button class="k-${id}" onClick={() => { out := out + " ${id}:" + ${read.replace(/V/g, "c")} }}>.</button>`, ...(change ? [`<button class="kg-${id}" onClick={() => { ${change.replace(/V/g, "c")}; out := out + " g${id}" }}>.</button>`] : [])]).filter(s => s.includes('"k-context"') || s.includes('"kg-context"')).join("")}<i class="ko">{out}</i></span>\n}\n`;
  for (const [vk, v] of Object.entries(VALUES)) {
    const ways = NOW.filter(([id]) => id !== "context" && !(id === "spread" && vk === "record"));
    const src = `context given: any\n${kid}export default component App() {\n${STATE}  box = makeBox()\n  source out := ""\n  provide given = ${v}\n  <div>\n${ways.map(([id, read, change]) => `    <button class="r-${id}" onClick={() => { out := out + " ${id}:" + ${read.replace(/V/g, v)} }}>.</button>\n${change ? `    <button class="g-${id}" onClick={() => { ${change.replace(/V/g, v)}; out := out + " g${id}" }}>.</button>\n` : ""}`).join("")}    <Kid />\n    <p class="o">{out}</p>\n    ${VIEW}\n  </div>\n}\n`;
    const entry = accepted(`what a handler hands JavaScript (${vk})`, src); if (!entry) continue;
    for (const production of [false, true]) {
      const h = new Runner(dir, entry, undefined, { production });
      try {
        const page = await h.open(await h.serve()); await sleep(200);
        for (const [id] of ways) { await page.click(`.r-${id}`); await sleep(60); }
        await page.click(".k-context"); await sleep(60);
        const said = `${await h.text(page, ".o")} ${await h.text(page, ".ko")}`;
        for (const [id] of [...ways, ["context"]]) check(`${id}, ${vk}: a plain value (${production ? "production" : "development"})`, new RegExp(`(^| )${id}:ok( |$)`).test(said), said);
        const n0 = h.problems.length;
        const grows = [...ways.filter(([, , g]) => g).map(([id]) => `.g-${id}`), ".kg-context"];
        if (production) for (const g of grows) { await page.click(g); await sleep(80); }
        const after = h.problems.slice(n0), v1 = await h.text(page, ".v");
        if (production) check(`each change in place (${grows.length}), ${vk}: in production the source is as it was`, v1 === "3,1" && !after.length, { v1, after });
        else {
          // (each change is clicked alone, so the error it draws is its own)
          for (const g of grows) { const m = h.problems.length; await page.click(g); await sleep(80); const mine = h.problems.slice(m); check(`${g.replace(/^\.k?g-/, "")}, ${vk}: a change in place is the guard's error in development`, mine.length === 1 && GUARD.test(mine[0]) && (await h.text(page, ".v")) === "3,1", { mine: mine.map(p => p.slice(0, 200)) }); }
        }
      } catch (e) { check(`what a handler hands JavaScript (${vk}, ${production ? "production" : "development"}) runs`, false, String(e.stack ?? e)); }
      await h.close().catch(() => {});
    }
  }
}

// ---------------------------------------------------------------- what is made where the component is made (RG-6)
// (bound where the component is made, a value is given as it is there: a reactive one is `peek`'s, SNAPSHOT_ARGUMENT)
const ONCE = { peek: "peek(items)", equation: "peek(sorted)", record: "peek({ rows: items })" };
for (const [vk, v] of Object.entries(ONCE)) {
  for (const [what, made] of [["fn", `keepFn(${v})`], ["class", `new Keeper(${v})`]]) {
    const src = `export default component App() {\n${STATE}  source said := 0\n  k = ${made}\n  <div>\n    <p class="o">{k.said}</p>\n    <button class="add" onClick={() => { said := k.add() }}>.</button>\n    <p class="s">{said}</p>\n    <button class="more" onClick={() => { items := (xs) => [...xs, { n: 4 }] }}>.</button>\n    ${VIEW}\n  </div>\n}\n`;
    const entry = accepted(`instantiates, a ${what}'s (${vk})`, src); if (!entry) continue;
    for (const production of [false, true]) {
      const h = new Runner(dir, entry, undefined, { production });
      try {
        const page = await h.open(await h.serve()); await sleep(250);
        const said = await h.text(page, ".o");
        check(`instantiates (${what}), ${vk}: a plain value (${production ? "production" : "development"})`, said === "ok", said);
        await page.click(".add"); await sleep(100); await page.click(".add"); await sleep(100);
        const s = await h.text(page, ".s"), v1 = await h.text(page, ".v");
        await page.click(".more"); await sleep(100);
        const v2 = await h.text(page, ".v");
        // (it kept a list of 2 rows and pushes one on each call: 3, then 4 — and none of them is the store's, which a
        // write of the program's shows: 3,1,4)
        check(`instantiates (${what}), ${vk}: what the library keeps grows when it pushes, and the source does not (${production ? "production" : "development"})`, s === "4" && v1 === "3,1" && v2 === "3,1,4" && !h.problems.length, { s, v1, v2, problems: h.problems.slice(0, 2) });
      } catch (e) { check(`instantiates (${what}, ${vk}, ${production ? "production" : "development"}) runs`, false, String(e.stack ?? e)); }
      await h.close().catch(() => {});
    }
  }
  for (const [what, line] of [["fn", `g = growFn(${v})`], ["class", `g = new Growing(${v})`]]) {
    const entry2 = accepted(`instantiates (${what}) that changes what it is given (${vk})`, `export default component App() {\n${STATE}  ${line}\n  <div>${VIEW}</div>\n}\n`); if (!entry2) continue;
    for (const production of [false, true]) {
      const h = new Runner(dir, entry2, undefined, { production });
      try {
        const page = await h.open(await h.serve()); await sleep(250);
        const v1 = await h.text(page, "div").catch(() => "");
        if (production) check(`instantiates (${what}), ${vk}: a change in place leaves the source as it was (production)`, v1 === "3,1" && !h.problems.some(p => STORE_WARN.test(p)), { v1, problems: h.problems.slice(0, 2) });
        else check(`instantiates (${what}), ${vk}: a change in place is the guard's error (development)`, h.problems.some(p => GUARD.test(p)) && !h.problems.some(p => STORE_WARN.test(p)), h.problems.slice(0, 3));
      } catch (e) { check(`instantiates (${what}, ${vk}) runs`, false, String(e.stack ?? e)); }
      await h.close().catch(() => {});
    }
  }
}

// ---------------------------------------------------------------- readers: what Solid gives (decided, see the head)
{
  const src = `export default component App() {\n${STATE}  source said := ""\n  <div>\n    <Show value={items} />\n    <LibProvider value={items}><Reader /></LibProvider>\n    <button class="ask" onClick={() => { said := ask(() => items) }}>.</button>\n    <p class="s">{said}</p>\n    <button class="more" onClick={() => { items := xs => [...xs, { n: 4 }] }}>.</button>\n    ${VIEW}\n  </div>\n}\n`;
  const entry = accepted("a prop of a JavaScript component, a library provider's value, a closure's answer", src);
  if (entry) for (const production of [false, true]) {
    const h = new Runner(dir, entry, undefined, { production });
    try {
      const page = await h.open(await h.serve()); await sleep(250);
      await page.click(".ask"); await sleep(80);
      const got = { prop: await h.text(page, ".pv"), ctx: await h.text(page, ".cv"), ask: await h.text(page, ".s") };
      // (a provider reads its value once, where it is made — Solid's context is no reader: given a source, Solid's
      // development build says so, STRICT_READ_UNTRACKED, as it does of \`<Ctx value={items()}>\` in plain Solid)
      check(`a prop, a provider's value, a closure's answer: the store as Solid gives it (${production ? "production" : "development"})`, got.prop === "DataCloneError" && got.ctx === "DataCloneError" && got.ask === "DataCloneError" && h.problems.every(p => /STRICT_READ_UNTRACKED\] Reactive value read directly in <LibProvider>/.test(p)), { got, problems: h.problems.slice(0, 2) });
    } catch (e) { check(`readers (${production ? "production" : "development"}) run`, false, String(e.stack ?? e)); }
    await h.close().catch(() => {});
  }
  const entry2 = accepted("a JavaScript component that changes its prop in place", `export default component App() {\n${STATE}  <div><GrowShow value={items} />${VIEW}</div>\n}\n`);
  if (entry2) for (const production of [false, true]) {
    const h = new Runner(dir, entry2, undefined, { production });
    try {
      const page = await h.open(await h.serve()); await sleep(250);
      const v1 = await h.text(page, ".v");
      check(`…its change is Solid's own refusal, as in plain Solid: ${production ? "dropped in production" : "STORE_WRITE_OUTSIDE_SETTER in development"}`, v1 === "3,1" && (production ? !h.problems.length : h.problems.some(p => STORE_WARN.test(p))), { v1, problems: h.problems.slice(0, 2) });
    } catch (e) { check(`a component that changes its prop (${production ? "production" : "development"}) runs`, false, String(e.stack ?? e)); }
    await h.close().catch(() => {});
  }
}

// ---------------------------------------------------------------- R10: a change in place stays the callee's
// The sixth review's N6-4 (r6 g05, g07, L2) and known-limits R5's second half, in one program: a JS fn that pushes into,
// reverses or edits what it is lent — a list in a record written at the call, a child's prop, the rows of a list's own
// method, a local that names a row. `raw` reads what the next lend is handed: the store's own data.
{
  const src = `component Child(props: { items: string[] }) {
  source n := 0
  <span><i class="c">{n}</i><button class="rev" onClick={() => { n := reverseIt(props.items) }}>.</button></span>
}
export default component App() {
  source todos: string[] := ["a"]
  source names: string[] := ["a", "b", "c"]
  source rows: { id: number; tags: string[] }[] := [{ id: 1, tags: ["a"] }]
  source said := ""
  source data := ""
  <div>
    <p class="v">{todos.join(",")} | {names.join(",")} | {rows[0].tags.join(",")}</p>
    <button class="add" onClick={() => { addTo({ list: todos }) }}>.</button>
    <Child items={names} />
    <button class="each" onClick={() => { rows.forEach(tagRow) }}>.</button>
    <button class="local" onClick={() => { let t = rows[0]; said := said + " " + tagRow(t) }}>.</button>
    <button class="raw" onClick={() => { data := shape({ todos: todos, names: names, rows: rows }) }}>.</button>
    <p class="s">{said}</p><p class="d">{data}</p>
  </div>
}
`;
  const entry = accepted("R10: helpers that change what they are lent (a record's list, a prop, a list's rows, a local)", src);
  const VIEW0 = "a | a,b,c | a", RAW0 = '{"todos":["a"],"names":["a","b","c"],"rows":[{"id":1,"tags":["a"]}]}', CHANGES = [".add", ".rev", ".each", ".local", ".local"];
  if (entry) for (const production of [false, true]) {
    const h = new Runner(dir, entry, undefined, { production });
    try {
      const page = await h.open(await h.serve()); await sleep(200);
      const mine = [];
      for (const c of CHANGES) { const m = h.problems.length; await page.click(c); await sleep(80); mine.push(h.problems.slice(m)); }
      await page.click(".raw"); await sleep(80);
      const got = { view: await h.text(page, ".v"), raw: await h.text(page, ".d"), said: await h.text(page, ".s"), child: await h.text(page, ".c") };
      if (production) {
        // each helper changed a copy of its own (reverseIt answered its length; tagRow saw its own push, 2 each time — on
        // eef62e69 the pushes piled up in the store's row: 3, 4), nothing is said, and the store's data is what the view shows
        check("R10 (production): each change in place is the callee's own — the view and the store's data, read raw, are as they were", got.view === VIEW0 && got.raw === RAW0 && got.said === "2 2" && got.child === "3" && !h.problems.length, { got, problems: h.problems.slice(0, 2) });
      } else {
        check("R10 (development): each change in place is the guard's error, naming the callee", mine.every(m => m.length === 1 && GUARD.test(m[0])) && /addTo\(…\)/.test(mine[0][0]) && /reverseIt\(…\)/.test(mine[1][0]) && /tagRow\(…\)/.test(mine[2][0]) && /tagRow\(…\)/.test(mine[3][0]), mine.map(m => m.map(p => p.slice(0, 160))));
        check("R10 (development): …and the view and the store's data are as they were", got.view === VIEW0 && got.raw === RAW0 && got.said === "" && got.child === "0", got);
      }
    } catch (e) { check(`R10 (${production ? "production" : "development"}) runs`, false, String(e.stack ?? e)); }
    await h.close().catch(() => {});
  }
}

rmSync(dir, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed${process.env.LEND_TOOLS ? ` (tools: ${TOOLS})` : ""}`);
process.exit(fail ? 1 : 0);
