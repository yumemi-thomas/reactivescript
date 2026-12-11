// 06 ST-2, ST-2d (Simplify S1, 2026-12-11; first written for re-check 15's F-C, 2026-12-02): a source's list or record is one
// object for its life, written in place, as a Solid store (ST-2). The guide's undo — `past := p => [...p, items]; items :=
// [...items, n]` — kept that object in the history, so the next write of the list changed every entry and undo put back
// nothing (r15's p42, p44, app c04); the same for a local kept across a write (a rollback). Each such keep is refused
// (ALIASED_STATE) where a write shows it, with the same write printed with a copy built from the type. An action's argument
// is a copy at the call (06 AC-1j): what the action keeps of it no write of the source reaches, and it is accepted as written.
// Here every case runs through both checkers; each ALIASED_STATE is pasted as printed (compiler/test/paste-apply.mjs's
// `copy`) until none is left — both checkers accept the result alike and rx-tsc is clean — and the program then runs in
// Chromium, development and production, to the frame it should end on, with nothing in the console. A keep that no write
// shows, and a row kept by itself (a selection: the row is shared, ST-2, so it follows an edit), are accepted as written.
// ALIASING_TOOLS=<a checkout> runs another checkout's compiler and runtime.
//   node compiler/test/aliasing.mjs [filter]
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const TOOLS = process.env.ALIASING_TOOLS ? path.resolve(process.env.ALIASING_TOOLS) : path.resolve(here, "../..");
const { ws, workspace, both, rxTsc, Runner } = await import(pathToFileURL(path.join(TOOLS, "bench/harness.mjs")).href);
const { appliers } = await import(pathToFileURL(path.join(TOOLS, "compiler/test/paste-apply.mjs")).href);
const { TSCONFIG_TEXT } = await import("./pasted-cases.mjs");
if (!process.env.ALIASING_TOOLS) workspace();
const { APPLY } = appliers({ repo: TOOLS, ws });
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
// [name, what, main.rx, clicks, the text of .out at the end (the program as the checkers leave it: each printed copy pasted)]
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
  ["keyed-row-apart", "a keyed list kept in a history (its rows copied), then written whole: each row keeps its object and its region's state (ST-4a), and the history its values", `type T = { id: number; text: string }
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
}`, [".h1", ".h2", ".edit"], "hitaz1 hitb1 edit| a,b", null],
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
  ["row-kept", "a row kept by itself and inside a record is the row (ST-2): the keyed write of the list reaches both (k22)", `type T = { id: number; text: string; done: boolean }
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
}`, [".snap", ".sel", ".ed"], "a!+ ; a! ; a!+", null],
  ["row-revert", "a row kept to put back is the row (ST-2): the keyed edit reaches it, so revert puts back the edited row — the copy to keep is the author's, `{ ...t }` (k17)", `type T = { id: number; text: string }
export default component App() {
  source todos: T[] key id := [{ id: 1, text: "a" }]
  source lastRow: T | null := null
  <div class="out">
    {for t in todos { <button class="ed" onClick={() => { lastRow := t; todos := todos.map(x => x.id == t.id ? { ...x, text: x.text + "!" } : x) }}>ed</button> }}
    <button class="rev" onClick={() => { if (lastRow != null) { let r = lastRow; todos := todos.map(x => x.id == r.id ? r : x) } }}>rev</button>
    <p>{todos.map(t => t.text).join(",")}|L:{lastRow == null ? "-" : lastRow.text}</p>
  </div>
}`, [".ed", ".ed", ".rev"], "a!!|L:a!!", null],
  ["argument-path", "a list kept through an action's argument, then written along a path (q06)", `export default component App() {
  source items: number[] := [1, 2]
  source past: number[][] := []
  action keep(list: number[]) { past := p => [...p, list] }
  <div class="out">
    <button class="keep" onClick={() => keep(items)}>keep</button>
    <button class="poke" onClick={() => { items[0] := 9 }}>poke</button>
    <p>{items.join(",")} | {past.map(p => p.join(",")).join(" / ")}</p>
  </div>
}`, [".keep", ".poke"], "9,2 | 1,2", null],
  ["kept-row", "a keyed row selected by itself, then the list written whole: the selection is the row (ST-2), and follows it", `type T = { id: number; text: string; done: boolean }
export default component App() {
  source todos: T[] key id := [{ id: 1, text: "a", done: false }, { id: 2, text: "b", done: false }]
  source selected: T | null := null
  <div class="out">
    {for t in todos {
      <button class={"sel" + str(t.id)} onClick={() => { selected := t }}>{t.text}{selected == t ? "*" : ""}</button>
      <button class={"toggle" + str(t.id)} onClick={() => { todos := todos.map(x => x.id == t.id ? { ...x, done: !x.done } : x) }}>t</button>
    }}
    <p>list:{todos.map(t => t.text + (t.done ? "+" : "-")).join(",")}|detail:{selected == null ? "none" : selected.text + (selected.done ? "+" : "-")}</p>
  </div>
}`, [".sel1", ".toggle1"], "list:a+,b-|detail:a+", null],
  ["kept-row-path", "a keyed row selected, then written along a path of the list", `type T = { id: number; text: string }
export default component App() {
  source todos: T[] key id := [{ id: 1, text: "a" }, { id: 2, text: "b" }]
  source selected: T | null := null
  <div class="out">
    <button class="sel" onClick={() => { selected := todos[0] }}>sel</button>
    <button class="z" onClick={() => { todos[0].text := "Z" }}>z</button>
    <p>{todos.map((t) => t.text).join(",")}|{selected == null ? "-" : selected.text}</p>
  </div>
}`, [".sel", ".z"], "Z,b|Z", null],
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
  for (const [f, text] of Object.entries({ ...API, "main.rx": src, "tsconfig.json": TSCONFIG_TEXT })) writeFileSync(path.join(dir, f), text);
  return dir;
};
const said = x => x.diagnostics.filter(d => d.code === "ALIASED_STATE");
const others = x => x.diagnostics.filter(d => d.code !== "ALIASED_STATE");
for (const [name, what, src, sels, want] of CASES) {
  if (filter && !name.includes(filter)) continue;
  const dir = stage(name, src), main = path.join(dir, "main.rx");
  let r = both(main), pasted = [];
  if (!check(`${name}: both checkers agree, nothing but ALIASED_STATE refused`, r.agree && !others(r.crate).length && !others(r.ref).length && said(r.crate).map(d => d.message).join("\n") === said(r.ref).map(d => d.message).join("\n"), show(r))) continue;
  while (said(r.crate).length && pasted.length < 8) {
    const d = said(r.crate)[0];
    try { APPLY.copy({ code: d.code, msg: d.message, file: "main.rx", line: d.line }, dir); } catch (e) { check(`${name}: the printed copy pastes`, false, `${e.message}: ${d.message}`); break; }
    pasted.push(/write `([^`]+)` in place of/.exec(d.message)?.[1]); r = both(main);
  }
  if (pasted.length && !check(`${name}: ${pasted.length} printed cop${pasted.length > 1 ? "ies" : "y"} pasted (${pasted.map(x => `\`${x}\``).join(", ")}): accepted by both checkers alike, rx-tsc clean`, r.agree && !r.crate.diagnostics.length && !r.ref.diagnostics.length && String(rxTsc(dir)) === "", show(r) + " " + String(rxTsc(dir)))) continue;
  for (const production of [false, true]) {
    const got = await run(dir, clicks(...sels), production);
    check(`${name} (${production ? "production" : "development"}${pasted.length ? ", copies pasted" : ", as written"}): ${what} — ends on ${JSON.stringify(want)}`, (got.seen.endsWith(want) || (got.full ?? "").endsWith(want)) && !got.problems.length, got);
  }
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
