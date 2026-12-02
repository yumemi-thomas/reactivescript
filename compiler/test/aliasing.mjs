// 02 W-1a, 06 ST-2a (re-check 15's F-C, 2026-12-02): a source's list or record kept somewhere else is its value when it
// was kept. The guide's undo — `past := p => [...p, items]; items := [...items, n]` — kept Solid's store of the list in the
// history, so the next write of the list changed every entry and undo put back nothing, in both builds (r15's p42, p44,
// app c04); the same for a local kept across a write (a rollback) and an action's argument. Here each runs in Chromium,
// development and production, and must show what the interpreter shows (ref/aliasing.ts holds the generated family).
// What is shared stays shared (ST-2, S-region-3): a path write of a record a history keeps reaches the history — that is
// ALIASED_STATE's advice, and its printed copy, pasted, keeps the history as it was.
// ALIASING_TOOLS=<a checkout> runs another checkout's compiler and runtime: the positive control (123ae8cd fails the undo,
// the plain history, the rollback and the argument in both builds).
//   node compiler/test/aliasing.mjs [filter]
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const TOOLS = process.env.ALIASING_TOOLS ? path.resolve(process.env.ALIASING_TOOLS) : path.resolve(here, "../..");
const { ws, workspace, both, Runner } = await import(pathToFileURL(path.join(TOOLS, "bench/harness.mjs")).href);
if (!process.env.ALIASING_TOOLS) workspace();
const root = path.join(ws, "aliasing"); rmSync(root, { recursive: true, force: true }); mkdirSync(root, { recursive: true });
const filter = process.argv[2];
let pass = 0, fail = 0;
const check = (name, ok, got) => { ok ? pass++ : fail++; console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n    ${String(typeof got === "string" ? got : JSON.stringify(got)).slice(0, 900)}`}`); return ok; };
const sleep = ms => new Promise(res => setTimeout(res, ms));
const show = r => `crate: ${r.crate.diagnostics.map(d => `${d.code}@${d.line}`).join(",") || "accepted"} / ref: ${r.ref.diagnostics.map(d => `${d.code}@${d.line}`).join(",") || "accepted"}`;
const API = {
  "api.js": `export const save = (ok) => new Promise((r, no) => setTimeout(() => ok ? r(ok) : no(new Error("refused")), 300))\n`,
  "api.d.rx": `export fn save(ok: boolean): Promise<boolean>\n`,
};
const clicks = (...sels) => `(async () => { for (const s of ${JSON.stringify(sels)}) { document.querySelector(s).click(); await new Promise((r) => setTimeout(r, 120)); } })()`;
// [name, what, main.rx, clicks, the text of .out at the end, advice expected]
const CASES = [
  ["undo", "the guide's undo: an updater keeps the list, then the list is written whole (p42)", `export default component App() {
  source items: number[] := [1]
  source past: number[][] := []
  <div class="out">
    <button class="add" onClick={() => { past := p => [...p, items]; items := [...items, items.length + 1] }}>add</button>
    <button class="undo" onClick={() => { let prev = past[past.length - 1]; past := p => p.slice(0, -1); items := prev }}>undo</button>
    <p>{items.join(",")} | {past.map(p => p.join(",")).join(" / ")}</p>
  </div>
}`, [".add", ".add", ".undo"], "1,2 | 1", null],
  ["history", "a history written whole, then the list (p44)", `export default component App() {
  source items: number[] := [1]
  source past: number[][] := []
  <div class="out">
    <button class="add" onClick={() => { past := [...past, items]; items := [...items, items.length + 1] }}>add</button>
    <p>{items.join(",")} | {past.map(p => p.join(",")).join(" / ")}</p>
  </div>
}`, [".add", ".add"], "1,2,3 | 1 / 1,2", null],
  ["keyed-undo", "a keyed list's undo: the history keeps the rows, a row a later write keeps by its key is the same row (ST-4a)", `type T = { id: number; text: string }
export default component App() {
  source todos: T[] key id := [{ id: 1, text: "a" }]
  source past: T[][] := []
  <div class="out">
    <button class="add" onClick={() => { past := p => [...p, todos]; todos := [...todos, { id: todos.length + 1, text: "n" }] }}>add</button>
    <button class="undo" onClick={() => { let prev = past[past.length - 1]; past := p => p.slice(0, -1); todos := prev }}>undo</button>
    <p>{todos.map(t => t.text).join(",")} | {past.map(p => str(len(p))).join(" / ")}</p>
  </div>
}`, [".add", ".add", ".undo"], "a,n | 1", null],
  ["rollback", "a local kept across a write: the list written back from it is the list as it was", `export default component App() {
  source items: string[] := ["a"]
  <div class="out">
    <button class="bad" onClick={() => { let before = items; items := [...items, "b"]; items := before }}>bad</button>
    <p>{items.join(",")}</p>
  </div>
}`, [".bad"], "a", null],
  ["argument", "an action's argument: the list as it was at the call", `import { save } from "./api.js"
export default component App() {
  source items: string[] := ["a"]
  source kept: string[][] := []
  action keep(list: string[]) { try { await save(true); kept := k => [...k, list] } catch (e) { } }
  <div class="out">
    <button class="go" onClick={() => keep(items)}>go</button>
    <button class="add" onClick={() => { items := [...items, "b"] }}>add</button>
    <p>{items.join(",")} | {kept.map(k => k.join(",")).join(" / ")}</p>
  </div>
}`, [".go", ".add"], "a,b | a", null],
  ["record-path", "a record kept, then written along a path: the history holds the same record (ST-2) — advised (p45)", `type P = { x: number }
export default component App() {
  source pos: P := { x: 0 }
  source trail: P[] := []
  <div class="out">
    <button class="move" onClick={() => { trail := t => [...t, pos]; pos.x := pos.x + 1 }}>move</button>
    <p>{pos.x} | {trail.map(p => str(p.x)).join(",")}</p>
  </div>
}`, [".move", ".move"], "2 | 2,2", "{ ...pos }"],
];
async function run(dir, script, production) {
  const h = new Runner(dir, "main.rx", undefined, { production });
  try {
    const page = await h.open(await h.serve()); await sleep(300);
    await page.evaluate(script); await sleep(500);
    return { seen: (await Promise.race([h.text(page, ".out"), sleep(3000).then(() => "<no answer in 3 s>")])).replace(/\s+/g, " ").replace(/^.*?(?=\S+ \|| ?[a-z0-9,]+$)/, "").trim(), problems: [...h.problems] };
  } catch (e) { return { seen: `run threw: ${String(e.message ?? e).slice(0, 200)}`, problems: [...h.problems] }; }
  finally { await h.close().catch(() => {}); }
}
const stage = (name, src) => {
  const dir = path.join(root, name); rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  for (const [f, text] of Object.entries({ ...API, "main.rx": src })) writeFileSync(path.join(dir, f), text);
  return dir;
};
for (const [name, what, src, sels, want, copy] of CASES) {
  if (filter && !name.includes(filter)) continue;
  const dir = stage(name, src), r = both(path.join(dir, "main.rx"));
  const advised = x => (x.advice ?? []).filter(d => d.code === "ALIASED_STATE");
  const errors = x => x.diagnostics;
  if (!check(`${name}: accepted by both checkers${copy ? ", ALIASED_STATE advised by both" : ", nothing advised"}`, r.agree && !errors(r.crate).length && !errors(r.ref).length && advised(r.crate).length === (copy ? 1 : 0) && advised(r.ref).length === (copy ? 1 : 0), show(r))) continue;
  for (const production of [false, true]) {
    const got = await run(dir, clicks(...sels), production);
    check(`${name} (${production ? "production" : "development"}): ${what} — ends on ${JSON.stringify(want)}`, got.seen.endsWith(want) && !got.problems.length, got);
  }
  if (!copy) continue;
  // the advice's copy, pasted where the record was kept: the history keeps each value
  const msg = advised(r.crate)[0].message;
  check(`${name}: the advice prints \`${copy}\``, msg.includes("`" + copy + "`"), msg);
  const dir2 = stage(`${name}-pasted`, src.replace("[...t, pos]", `[...t, ${copy}]`)), r2 = both(path.join(dir2, "main.rx"));
  if (!check(`${name}, the copy pasted: accepted by both checkers, nothing advised`, r2.agree && !r2.crate.diagnostics.length && !r2.ref.diagnostics.length && !advised(r2.crate).length && !advised(r2.ref).length, show(r2))) continue;
  for (const production of [false, true]) {
    const got = await run(dir2, clicks(...sels), production);
    check(`${name}, the copy pasted (${production ? "production" : "development"}): ends on "2 | 0,1"`, got.seen.endsWith("2 | 0,1") && !got.problems.length, got);
  }
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
