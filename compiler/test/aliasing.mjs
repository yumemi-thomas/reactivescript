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
  // re-check 16's F1: a keyed write changed the rows a history kept, where they were (q01, q09, q14, app c01)
  ["keyed-edit-undo", "a keyed list's row edited by map, then undone: the history keeps the row as it was (q01)", `type T = { id: number; text: string }
export default component App() {
  source todos: T[] key id := [{ id: 1, text: "a" }]
  source past: T[][] := []
  <div class="out">
    <button class="edit" onClick={() => { past := p => [...p, todos]; todos := todos.map(t => t.id == 1 ? { ...t, text: t.text + "z" } : t) }}>edit</button>
    <button class="undo" onClick={() => { let prev = past[past.length - 1]; past := p => p.slice(0, -1); todos := prev }}>undo</button>
    <p>{todos.map(t => t.text).join(",")} | {past.map(p => p.map(t => t.text).join(",")).join(" / ")}</p>
  </div>
}`, [".edit", ".edit", ".undo"], "az | a", null],
  ["keyed-redo", "a keyed list's undo then redo (q09)", `type T = { id: number; text: string }
export default component App() {
  source todos: T[] key id := [{ id: 1, text: "a" }, { id: 2, text: "b" }]
  source past: T[][] := []
  source future: T[][] := []
  <div class="out">
    <button class="edit" onClick={() => { past := p => [...p, todos]; future := []; todos := todos.map(t => t.id == 1 ? { ...t, text: "z" } : t) }}>edit</button>
    <button class="undo" onClick={() => { let prev = past[past.length - 1]; past := p => p.slice(0, -1); future := f => [todos, ...f]; todos := prev }}>undo</button>
    <button class="redo" onClick={() => { let next = future[0]; future := f => f.slice(1); past := p => [...p, todos]; todos := next }}>redo</button>
    <p>{todos.map(t => t.text).join(",")} | {past.map(p => p.map(t => t.text).join(",")).join(" / ")} | {future.map(p => p.map(t => t.text).join(",")).join(" / ")}</p>
  </div>
}`, [".edit", ".undo", ".redo", ".undo"], "a,b | | z,b", null],
  ["keyed-saved", "a keyed list saved whole, then edited: the saved copy is the list as it was (q14)", `type T = { id: number; text: string }
export default component App() {
  source todos: T[] key id := [{ id: 1, text: "a" }]
  source saved: T[] := []
  dirty = todos.map(t => t.text).join(",") != saved.map(t => t.text).join(",")
  <div class="out">
    <button class="snap" onClick={() => { saved := todos }}>snap</button>
    <button class="edit" onClick={() => { todos := todos.map(t => ({ ...t, text: t.text + "z" })) }}>edit</button>
    <p>{todos.map(t => t.text).join(",")} | {saved.map(t => t.text).join(",")} | {dirty ? "dirty" : "clean"}</p>
  </div>
}`, [".snap", ".edit", ".edit"], "azz | a | dirty", null],
  ["keyed-board", "a keyed board's cards moved twice, undone twice, redone once (app c01)", `type Card = { id: number; col: string }
export default component App() {
  source cards: Card[] key id := [{ id: 1, col: "todo" }, { id: 2, col: "todo" }]
  source past: Card[][] := []
  source future: Card[][] := []
  action move(id: number, col: string) { past := p => [...p, cards]; future := []; cards := cards.map(c => c.id == id ? { ...c, col: col } : c) }
  <div class="out">
    <button class="m1" onClick={() => move(1, "doing")}>1</button>
    <button class="m2" onClick={() => move(2, "done")}>2</button>
    <button class="undo" onClick={() => { let prev = past[past.length - 1]; past := p => p.slice(0, -1); future := f => [cards, ...f]; cards := prev }}>undo</button>
    <button class="redo" onClick={() => { let next = future[0]; future := f => f.slice(1); past := p => [...p, cards]; cards := next }}>redo</button>
    <p>{cards.map(c => c.col).join(",")} | {str(len(past))} | {str(len(future))}</p>
  </div>
}`, [".m1", ".m2", ".undo", ".undo", ".redo"], "doing,todo | 1 | 1", null],
  ["keyed-row-kept", "a keyed row nothing else keeps is changed where it is: its region's state stays (ST-4a), whole write or an action given the row", `type T = { id: number; done: boolean }
export default component App() {
  source todos: T[] key id := [{ id: 1, done: false }, { id: 2, done: false }]
  action toggle(t: T) { todos := todos.map(x => x.id == t.id ? { ...x, done: !x.done } : x) }
  <div class="out">
    {for t in todos {
      source hits := 0
      <button class={"h" + str(t.id)} onClick={() => { hits := hits + 1 }}>hit</button>
      <button class={"t" + str(t.id)} onClick={() => toggle(t)}>toggle</button>
      <span>{t.done ? "x" : "o"}{hits} </span>
    }}
    <p>| end</p>
  </div>
}`, [".h1", ".t1", ".h1", ".t1", ".t1", ".h2"], "x2 hittoggleo1 | end", null],
  ["keyed-row-apart", "a keyed row a history keeps is a new row once it is written (its region made again); the rows not written keep theirs", `type T = { id: number; text: string }
export default component App() {
  source todos: T[] key id := [{ id: 1, text: "a" }, { id: 2, text: "b" }]
  source past: T[][] := []
  <div class="out">
    {for t in todos {
      source hits := 0
      <button class={"h" + str(t.id)} onClick={() => { hits := hits + 1 }}>hit</button>
      <span>{t.text}{hits} </span>
    }}
    <button class="edit" onClick={() => { past := p => [...p, todos]; todos := todos.map(t => t.id == 1 ? { ...t, text: t.text + "z" } : t) }}>edit</button>
    <p>| {past.map(p => p.map(t => t.text).join(",")).join(" / ")}</p>
  </div>
}`, [".h1", ".h2", ".edit"], "hitaz0 hitb1 edit| a,b", null],
  // a guessed source's view is one optimistic store for its life (round E listed "a guessed source whose root is kept" as
  // open, unmeasured): what keeps it keeps its value as it is then
  ["guessed-keyed-undo", "a keyed list that is guessed, kept in a history, saved, then undone", `import { save } from "./api.js"
type T = { id: number; text: string }
export default component App() {
  source todos: T[] key id := [{ id: 1, text: "a" }, { id: 2, text: "b" }]
  source past: T[][] := []
  action edit() { past := p => [...p, todos]; guess todos := ts => ts.map(t => t.id == 1 ? { ...t, text: "z?" } : t); try { await save(true); todos := ts => ts.map(t => t.id == 1 ? { ...t, text: "z" } : t) } catch (e) { } }
  <div class="out">
    <button class="edit" onClick={() => edit()}>edit</button>
    <button class="undo" onClick={() => { let prev = past[past.length - 1]; past := p => p.slice(0, -1); todos := prev }}>undo</button>
    <button class="wait" onClick={() => { }}>wait</button>
    <p>{todos.map(t => t.text).join(",")} | {past.map(p => p.map(t => t.text).join(",")).join(" / ")}</p>
  </div>
}`, [".edit", ".wait", ".wait", ".wait", ".wait"], "z,b | a,b", null],
  ["guessed-undo", "a list with no key that is guessed, kept in a history, saved, then undone", `import { save } from "./api.js"
export default component App() {
  source items: string[] := ["a"]
  source past: string[][] := []
  action add() { past := p => [...p, items]; guess items := v => [...v, "n?"]; try { await save(true); items := v => [...v, "n"] } catch (e) { } }
  <div class="out">
    <button class="add" onClick={() => add()}>add</button>
    <button class="undo" onClick={() => { let prev = past[past.length - 1]; past := p => p.slice(0, -1); items := prev }}>undo</button>
    <button class="wait" onClick={() => { }}>wait</button>
    <p>{items.join(",")} | {past.map(p => p.join(",")).join(" / ")}</p>
  </div>
}`, [".add", ".wait", ".wait", ".wait", ".wait", ".undo"], "a |", null],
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
  // (round H, re-check 18's F1: a path write leaves what another place holds as it was — it reached the history, and
  // ALIASED_STATE advised a copy; the history keeps each value now, and nothing is advised)
  ["record-path", "a record kept, then written along a path: the history keeps the record as it was (p45)", `type P = { x: number }
export default component App() {
  source pos: P := { x: 0 }
  source trail: P[] := []
  <div class="out">
    <button class="move" onClick={() => { trail := t => [...t, pos]; pos.x := pos.x + 1 }}>move</button>
    <p>{pos.x} | {trail.map(p => str(p.x)).join(",")}</p>
  </div>
}`, [".move", ".move"], "2 | 0,1", null],
  // re-check 17's F1: a keyed row written into a source by itself, or inside a record — a source held in a signal (its
  // first value \`null\`) — was not held, and the next whole write changed it where it was (k22, k17; the interpreter's
  // S-r17-row* kept it)
  ["row-kept", "a row written by itself and inside a record, then the list written whole (k22)", `type T = { id: number; text: string; done: boolean }
type Snap = { row: T; at: number }
export default component App() {
  source todos: T[] key id := [{ id: 1, text: "a", done: false }]
  source snap: Snap | null := null
  source selected: T | null := null
  <div class="out">
    <button class="snap" onClick={() => { snap := { row: todos[0], at: 1 } }}>s</button>
    <button class="sel" onClick={() => { selected := todos[0] }}>l</button>
    <button class="ed" onClick={() => { todos := todos.map(x => ({ ...x, text: x.text + "!", done: true })) }}>e</button>
    <p>{todos.map(t => t.text + (t.done ? "+" : "-")).join(",")} ; {snap == null ? "-" : snap.row.text} ; {selected == null ? "-" : selected.text + (selected.done ? "+" : "-")}</p>
  </div>
}`, [".snap", ".sel", ".ed"], "a!+ ; a ; a-", null],
  ["row-revert", "an edit keeps the row as it was before, and revert puts it back (k17)", `type T = { id: number; text: string }
export default component App() {
  source todos: T[] key id := [{ id: 1, text: "a" }]
  source lastRow: T | null := null
  <div class="out">
    {for t in todos { <button class="ed" onClick={() => { lastRow := t; todos := todos.map(x => x.id == t.id ? { ...x, text: x.text + "!" } : x) }}>ed</button> }}
    <button class="rev" onClick={() => { if (lastRow != null) { let r = lastRow; todos := todos.map(x => x.id == r.id ? r : x) } }}>rev</button>
    <p>{todos.map(t => t.text).join(",")}|L:{lastRow == null ? "-" : lastRow.text}</p>
  </div>
}`, [".ed", ".ed", ".rev"], "a!|L:a!", null],
];
async function run(dir, script, production) {
  const h = new Runner(dir, "main.rx", undefined, { production });
  try {
    const page = await h.open(await h.serve()); await sleep(300);
    await page.evaluate(script); await sleep(500);
    const full = (await Promise.race([h.text(page, ".out"), sleep(3000).then(() => "<no answer in 3 s>")])).replace(/\s+/g, " ").trim();
    return { seen: full.replace(/^.*?(?=\S+ \|| ?[a-z0-9,]+$)/, "").trim(), full, problems: [...h.problems] };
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
  const advised = x => (x.advice ?? []).filter(d => d.code === "ALIASED_STATE");   // (retired in round H: never said now)
  const errors = x => x.diagnostics;
  if (!check(`${name}: accepted by both checkers${copy ? ", ALIASED_STATE advised by both" : ", nothing advised"}`, r.agree && !errors(r.crate).length && !errors(r.ref).length && advised(r.crate).length === (copy ? 1 : 0) && advised(r.ref).length === (copy ? 1 : 0), show(r))) continue;
  for (const production of [false, true]) {
    const got = await run(dir, clicks(...sels), production);
    check(`${name} (${production ? "production" : "development"}): ${what} — ends on ${JSON.stringify(want)}`, (got.seen.endsWith(want) || (got.full ?? "").endsWith(want)) && !got.problems.length, got);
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
// re-check 16's F3: a list kept through an action's argument, then written along a path (q06). Round H (re-check 18's
// F1): the path write leaves the history as it was, so nothing is advised (ALIASED_STATE advised the copy, retired), in
// both builds
if (!filter || "argument-path".includes(filter)) {
  const src = `export default component App() {
  source items: number[] := [1, 2]
  source past: number[][] := []
  action keep(list: number[]) { past := p => [...p, list] }
  <div class="out">
    <button class="keep" onClick={() => keep(items)}>keep</button>
    <button class="poke" onClick={() => { items[0] := 9 }}>poke</button>
    <p>{items.join(",")} | {past.map(p => p.join(",")).join(" / ")}</p>
  </div>
}`;
  const dir = stage("argument-path", src), r = both(path.join(dir, "main.rx"));
  if (check("argument-path: accepted by both checkers, nothing advised", r.agree && !r.crate.diagnostics.length && !r.ref.diagnostics.length && !(r.crate.advice ?? []).length && !(r.ref.advice ?? []).length, show(r)))
    for (const production of [false, true]) { const got = await run(dir, clicks(".keep", ".poke"), production); check(`argument-path (${production ? "production" : "development"}): the history keeps the list as it was — ends on "9,2 | 1,2"`, got.seen.endsWith("9,2 | 1,2") && !got.problems.length, got); }
}
// Round G (re-check 17's known limit): \`selected := t\` keeps the row as it was (W-1a, ST-4a, F1 above), so a selection
// no longer follows an edit of the row (k03, app c02's "Now playing ♥"). KEPT_ROW advises keeping the key, with the edit
// printed whole; pasted as printed it is accepted, rx-tsc is clean, and the selection follows in both builds. Not advised
// where the row is put back (row-revert above).
if (!filter || "kept-row".includes(filter)) {
  const src = `type T = { id: number; text: string; done: boolean }
export default component App() {
  source todos: T[] key id := [{ id: 1, text: "a", done: false }, { id: 2, text: "b", done: false }]
  source selected: T | null := null
  <div class="out">
    {for t in todos {
      <button class={"sel" + str(t.id)} onClick={() => { selected := t }}>{t.text}{selected == t ? "*" : ""}</button>
      <button class={"toggle" + str(t.id)} onClick={() => { todos := todos.map(x => x.id == t.id ? { ...x, done: !x.done } : x) }}>t</button>
    }}
    <button class="none" onClick={() => { selected := null }}>x</button>
    <p>list:{todos.map(t => t.text + (t.done ? "+" : "-")).join(",")}|detail:{selected == null ? "none" : selected.text + (selected.done ? "+" : "-")}</p>
  </div>
}`;
  const adv = x => (x.advice ?? []).filter(d => d.code === "KEPT_ROW");
  const dir = stage("kept-row", src), r = both(path.join(dir, "main.rx"));
  if (check("kept-row: accepted, KEPT_ROW advised by both checkers with the same message", r.agree && !r.crate.diagnostics.length && !r.ref.diagnostics.length && adv(r.crate).length === 1 && adv(r.ref).length === 1 && adv(r.crate)[0].message === adv(r.ref)[0].message, show(r) + JSON.stringify([adv(r.crate), adv(r.ref)]))) {
    for (const production of [false, true]) { const got = await run(dir, clicks(".sel1", ".toggle1"), production); check(`kept-row (${production ? "production" : "development"}): the kept row is the row as it was — "list:a+,b-|detail:a-"`, (got.full ?? "").endsWith("list:a+,b-|detail:a-") && !got.problems.length, got); }
    const msg = adv(r.crate)[0].message;
    const m = /keep its key: write `([^`]*)` and `([^`]*)` in place of `([^`]*)` \(line \d+\), and (.*)\. Where/.exec(msg);
    if (check("kept-row: the advice prints the declarations and each write", !!m, msg)) {
      let pasted = src.replace(m[3], `${m[1]}\n  ${m[2]}`);
      for (const e of m[4].matchAll(/`([^`]*)` in place of `([^`]*)` \(line \d+\)/g)) pasted = pasted.replace(e[2], e[1]);
      const dir2 = stage("kept-row-pasted", pasted), r2 = both(path.join(dir2, "main.rx"));
      if (check("kept-row, pasted: accepted by both checkers, nothing advised", r2.agree && !r2.crate.diagnostics.length && !r2.ref.diagnostics.length && !adv(r2.crate).length && !adv(r2.ref).length, show(r2) + "\n" + pasted)) {
        { const { TSCONFIG_TEXT } = await import("./pasted-cases.mjs"); const { spawnSync } = await import("node:child_process"); writeFileSync(path.join(dir2, "tsconfig.json"), TSCONFIG_TEXT); const t = spawnSync(process.execPath, [path.join(TOOLS, "tooling/rx-language-server/bin/tsc.js"), "-p", "."], { cwd: dir2, encoding: "utf8", timeout: 300000 }); const out = (t.stdout ?? "") + (t.stderr ?? ""); check("kept-row, pasted: rx-tsc clean", t.status === 0 && !/error/.test(out), out.slice(0, 600)); }
        for (const production of [false, true]) {
          const got = await run(dir2, clicks(".sel1", ".toggle1"), production);
          check(`kept-row, pasted (${production ? "production" : "development"}): the selection follows the row — "list:a+,b-|detail:a+"`, (got.full ?? "").endsWith("list:a+,b-|detail:a+") && (got.full ?? "").includes("a*") && !got.problems.length, got);
          const got2 = await run(dir2, clicks(".sel1", ".none"), production);
          check(`kept-row, pasted (${production ? "production" : "development"}): \`null\` clears it`, (got2.full ?? "").endsWith("detail:none") && !got2.problems.length, got2);
        }
      }
    }
  }
  const [, rr] = [0, both(path.join(stage("kept-row-revert", CASES.find(c => c[0] === "row-revert")[2]), "main.rx"))];
  check("row-revert: a row put back is a copy on purpose — KEPT_ROW not advised", !adv(rr.crate).length && !adv(rr.ref).length, JSON.stringify([adv(rr.crate), adv(rr.ref)]));
}
// Round H (re-check 18): KEPT_ROW where r18 found it silent or its edit not whole — F3, a row picked from an equation
// that filters the keyed list, whose Close reads only the row's key (it was taken for a put-back: c02's detail panel);
// F4, a `T | undefined` source (the edit printed `| null := null` and `?? null`: rx-tsc TS18047, a crash at mount); and
// a path write of the list, which leaves a kept row as it was now (h03). Each: advised alike by both checkers, the edit
// pasted as printed accepted, rx-tsc clean, and the source follows the row in both builds.
for (const [name, src, sels, before, after] of [
  ["kept-row-filtered", `type T = { id: number; text: string; open: boolean }
export default component App() {
  source todos: T[] key id := [{ id: 1, text: "a", open: true }, { id: 2, text: "b", open: true }]
  source selected: T | null := null
  shown = todos.filter((t) => t.open)
  <div class="out">
    {for t in shown { <button class={"s" + str(t.id)} onClick={() => { selected := t }}>{t.text}</button> }}
    <button class="close" onClick={() => { if (selected != null) { let id = selected.id; todos := todos.map((x) => x.id == id ? { ...x, open: false } : x) } }}>close</button>
    <p>{todos.map((t) => t.text + (t.open ? "+" : "-")).join(",")}|{selected == null ? "-" : selected.text + (selected.open ? " open" : " closed")}</p>
  </div>
}`, [".s1", ".close"], "a-,b+|a open", "a-,b+|a closed"],
  ["kept-row-undefined", `type T = { id: number; text: string }
export default component App() {
  source todos: T[] key id := [{ id: 1, text: "a" }, { id: 2, text: "b" }]
  source cur: T | undefined := undefined
  <div class="out">
    <button class="c" onClick={() => { cur := todos[0] }}>c</button>
    <button class="up" onClick={() => { todos := todos.map((x) => x.id == 1 ? { ...x, text: "A" } : x) }}>up</button>
    <p>{todos.map((t) => t.text).join(",")}|{cur == undefined ? "-" : cur.text}</p>
  </div>
}`, [".c", ".up"], "A,b|a", "A,b|A"],
  ["kept-row-path", `type T = { id: number; text: string }
export default component App() {
  source todos: T[] key id := [{ id: 1, text: "a" }, { id: 2, text: "b" }]
  source selected: T | null := null
  <div class="out">
    <button class="sel" onClick={() => { selected := todos[0] }}>sel</button>
    <button class="z" onClick={() => { todos[0].text := "Z" }}>z</button>
    <p>{todos.map((t) => t.text).join(",")}|{selected == null ? "-" : selected.text}</p>
  </div>
}`, [".sel", ".z"], "Z,b|a", "Z,b|Z"],
]) {
  if (filter && !name.includes(filter)) continue;
  const adv = x => (x.advice ?? []).filter(d => d.code === "KEPT_ROW");
  const dir = stage(name, src), r = both(path.join(dir, "main.rx"));
  if (!check(`${name}: accepted, KEPT_ROW advised by both checkers with the same message`, r.agree && !r.crate.diagnostics.length && !r.ref.diagnostics.length && adv(r.crate).length === 1 && adv(r.ref).length === 1 && adv(r.crate)[0].message === adv(r.ref)[0].message, show(r) + JSON.stringify([adv(r.crate), adv(r.ref)]))) continue;
  for (const production of [false, true]) { const got = await run(dir, clicks(...sels), production); check(`${name} (${production ? "production" : "development"}): as written, the kept row as it was — "${before}"`, (got.full ?? "").endsWith(before) && !got.problems.length, got); }
  const msg = adv(r.crate)[0].message;
  const m = /keep its key: write `([^`]*)` and `([^`]*)` in place of `([^`]*)` \(line \d+\), and (.*)\. Where/.exec(msg);
  if (!check(`${name}: the advice prints the declarations and each write`, !!m, msg)) continue;
  let pasted = src.replace(m[3], `${m[1]}\n  ${m[2]}`);
  for (const e of m[4].matchAll(/`([^`]*)` in place of `([^`]*)` \(line \d+\)/g)) pasted = pasted.replace(e[2], e[1]);
  const dir2 = stage(`${name}-pasted`, pasted), r2 = both(path.join(dir2, "main.rx"));
  if (!check(`${name}, pasted: accepted by both checkers, nothing advised`, r2.agree && !r2.crate.diagnostics.length && !r2.ref.diagnostics.length && !adv(r2.crate).length && !adv(r2.ref).length, show(r2) + "\n" + pasted)) continue;
  { const { TSCONFIG_TEXT } = await import("./pasted-cases.mjs"); const { spawnSync } = await import("node:child_process"); writeFileSync(path.join(dir2, "tsconfig.json"), TSCONFIG_TEXT); const t = spawnSync(process.execPath, [path.join(TOOLS, "tooling/rx-language-server/bin/tsc.js"), "-p", "."], { cwd: dir2, encoding: "utf8", timeout: 300000 }); const out = (t.stdout ?? "") + (t.stderr ?? ""); check(`${name}, pasted: rx-tsc clean`, t.status === 0 && !/error/.test(out), out.slice(0, 600)); }
  for (const production of [false, true]) { const got = await run(dir2, clicks(...sels), production); check(`${name}, pasted (${production ? "production" : "development"}): the source follows the row — "${after}"`, (got.full ?? "").endsWith(after) && !got.problems.length, got); }
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
