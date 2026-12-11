// W-1a, ST-2 (re-check 15's F-C, 2026-12-02): what a source's list or record kept somewhere else holds after the source is
// written again — generated, as spellings.ts generates one mistake's forms. Each value (a list of numbers, a list of
// records, a keyed list, a keyed list in a record, a record), kept each way (an item of a list written to a history, of
// what an updater answers, a local kept across the write, the whole value written to another source, a row alone and in a
// record), then written each way (whole, by an updater, at a path of its root, at a path below, written back from the
// local, an undo after a path write). F-C (r15), F1 (r16) and F1 (r17) were programs of this family.
// Simplify S1 (2026-12-11, 06 ST-2d): a source's list or record is one store, shared where it is kept, as in Solid. Each
// program — its keeps and writes in actions, so the checker reads them — is checked, and where it keeps another source's
// whole value that a write would show, ALIASED_STATE's printed copy is pasted as printed until it is accepted (a program
// still refused fails). The interpreter's frames of the accepted program are then every runner's: the oracle (plain
// Solid; DV-33's write read as the runtime reads it, and as it is, counted), ref's emitter and the crate's, production
// and development. And no accepted keep may show a later write: the interpreter again with every whole value kept copied
// must show the same frames (ref/sequences.ts `sharing`, which holds sequences of the same operations to the same truth).
//   node --experimental-strip-types --no-warnings ref/aliasing.ts
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseScenario, runScenario } from "./src/scenario.ts";
import { accept, sharing, compiled, RUNNERS } from "./sequences.ts";
import { copyWholeKeeps, runUnchecked } from "./src/runtime.ts";

type Shape = { name: string; type: string; init: string; other: string; show: (x: string) => string; key?: string; whole: string; upd: string; root: string; below?: string;
  /** (round G, re-check 17's F1) a row of it, its type, and how a row shows */ row: string; rowType: string; showRow: (x: string) => string };
const shapes: Shape[] = [
  { name: "nums", type: "number[]", init: "[1, 2]", other: "[5]", show: x => `${x}.join(",")`, whole: "[...X, 9]", upd: "v => [...v, 8]", root: "X[0] := 7", row: "X[0]", rowType: "number", showRow: x => `str(${x})` },
  { name: "rows", type: "R[]", init: "[{ id: 1, n: 1 }]", other: "[{ id: 5, n: 5 }]", show: x => `${x}.map(r => str(r.n)).join(",")`, whole: "[...X, { id: 9, n: 9 }]", upd: "v => [...v, { id: 8, n: 8 }]", root: "X[0] := { id: 1, n: 7 }", below: "X[0].n := 6", row: "X[0]", rowType: "R", showRow: x => `str(${x}.n)` },
  { name: "keyed", type: "R[]", key: "id", init: "[{ id: 1, n: 1 }]", other: "[{ id: 5, n: 5 }]", show: x => `${x}.map(r => str(r.n)).join(",")`, whole: "[{ id: 1, n: 4 }, { id: 9, n: 9 }]", upd: "v => [...v, { id: 8, n: 8 }]", root: "X[0] := { id: 1, n: 7 }", below: "X[0].n := 6", row: "X[0]", rowType: "R", showRow: x => `str(${x}.n)` },
  { name: "keyed-edit", type: "R[]", key: "id", init: "[{ id: 1, n: 1 }, { id: 2, n: 2 }]", other: "[{ id: 5, n: 5 }]", show: x => `${x}.map(r => str(r.n)).join(",")`, whole: "X.map(r => r.id == 1 ? { ...r, n: r.n + 1 } : r)", upd: "v => v.map(r => r.id == 2 ? { ...r, n: r.n + 10 } : r)", root: "X[0] := { id: 1, n: 7 }", below: "X[0].n := 6", row: "X[0]", rowType: "R", showRow: x => `str(${x}.n)` },
  { name: "keyed-rec", type: "K", key: "id", init: "{ rows: [{ id: 1, n: 1 }] }", other: "{ rows: [{ id: 5, n: 5 }] }", show: x => `${x}.rows.map(r => str(r.n)).join(",")`, whole: "{ rows: X.rows.map(r => ({ ...r, n: r.n + 1 })) }", upd: "v => ({ rows: [...v.rows.map(r => ({ ...r, n: r.n + 10 })), { id: 8, n: 8 }] })", root: "X.rows := [{ id: 1, n: 7 }]", below: "X.rows[0].n := 6" , row: "X.rows[0]", rowType: "R", showRow: x => `str(${x}.n)` },
  { name: "rec", type: "O", init: "{ n: 1, m: { k: 1 } }", other: "{ n: 5, m: { k: 5 } }", show: x => `str(${x}.n) + "/" + str(${x}.m.k)`, whole: "{ n: 9, m: { k: 9 } }", upd: "v => ({ ...v, n: 8 })", root: "X.n := 7", below: "X.m.k := 6" , row: "X.m", rowType: "{ k: number }", showRow: x => `str(${x}.k)` },
];
const keeps: [string, (x: string, s: Shape) => string][] = [
  ["item", x => `h := [...h, ${x}]`],
  ["updater", x => `h := v => [...v, ${x}]`],
  ["whole", x => `w := ${x}`],
  // (round G, re-check 17's F1: a row written into a source by itself, and inside a record — a source whose first value is
  // \`null\`, held in a signal, whose writes the runtimes did not read for what they hold)
  ["row", (x, s) => `sr := ${s.row.replaceAll("X", x)}`],
  ["in-record", (x, s) => `tr := { row: ${s.row.replaceAll("X", x)} }`],
];
const out = fileURLToPath(new URL("./compile/.out/aliasing/", import.meta.url));
rmSync(out, { recursive: true, force: true }); mkdirSync(out, { recursive: true });
let n = 0, pastedPrograms = 0, copies = 0; const made: string[] = [], unshown: string[] = [];
/** The frames of a program run as it is (refused or not), and with every whole kept copied. */
const framesBoth = (name: string, text: string, acts: string[]): [string[], string[]] => {
  const md = `# ${name}\n\n## Program\n\n\`\`\`rx\n${text}\n\`\`\`\n\n## Frames\n\n| instant | action | frame | effect |\n| ------- | ------ | ----- | ------ |\n${["mount", ...acts.map((_, i) => `handler \`a${i}()\``)].map((x, i) => `| ${i} | ${x} | \`?\` | — |`).join("\n")}\n`;
  const run = () => { const r = runScenario(parseScenario(name, md, out)); const f: string[] = []; for (const l of r.lines) { const m = /instant (\d+): (?:expected frame '.*?' effects \[.*?\], got '(.*)' effects \[.*\]|(.*))$/.exec(l); if (m) f[Number(m[1])] = (m[2] ?? m[3]).trim(); } return f; };
  runUnchecked(true);
  try { const a = run(); copyWholeKeeps(true); try { return [a, run()]; } finally { copyWholeKeeps(false); } } finally { runUnchecked(false); }
};
for (const s of shapes) {
  const writes: [string, string][] = [["whole", `X := ${s.whole}`], ["updater", `X := ${s.upd}`], ["root", s.root], ...(s.below ? [["below", s.below] as [string, string]] : []), ["back", `let b = X; X := ${s.whole}; X := b`],
    // (an undo: what a history kept written back, after a path write of the list — r12's p53b)
    ["restore", `X := h.length > 0 ? h[h.length - 1] : X`]];
  for (const [kn, keep] of keeps) for (const [wn, write] of writes) {
    const X = "x", w = (t: string) => t.replaceAll("X", X);
    // the keep and the write in one action, then each again, then a local kept across a write in one action
    // (the undo after a path write of the list — r12's p53b — in actions of their own: in one, the second reads what the first
    // wrote, STALE_OWN_READ, W-4)
    const acts = wn === "restore" ? [w(keep(X, s)), w(s.root), w(write), w(keep(X, s)), w(s.root), w(write)] : [`${w(keep(X, s))}; ${w(write)}`, w(write), `${w(keep(X, s))}`, w(write), `let k = ${X}; ${w(write)}; h := [...h, k]`, w(write)];
    const program0 = `type R = { id: number; n: number }
type O = { n: number; m: { k: number } }
type K = { rows: R[] }
export default component App() {
  source x: ${s.type} ${s.key ? `key ${s.key} ` : ""}:= ${s.init}
  source h: ${s.type}[] := []
  source w: ${s.type} := ${s.other}
  source sr: ${s.rowType} | null := null
  source tr: { row: ${s.rowType} } | null := null
${acts.map((a, i) => `  action a${i}() { ${a} }`).join("\n")}
  <p>{${s.show("x")}} ; {h.map(e => ${s.show("e")}).join(" / ")} ; {${s.show("w")}} ; {sr == null ? "-" : ${s.showRow("sr")}} ; {tr == null ? "-" : ${s.showRow("tr.row")}}</p>
}`;
    const name = `S-alias-gen-${++n}`;
    const a = accept(program0);
    if (a.refused) { console.log(`FAIL ${name} (${s.name}, kept as ${kn}, written ${wn}): refused after ${a.pasted.length} printed cop${a.pasted.length === 1 ? "y" : "ies"} — ${a.refused.split("\n")[0]}`); process.exitCode = 1; continue; }
    if (a.pasted.length) {
      pastedPrograms++; copies += a.pasted.length;
      // (refused as written: does its sharing show in this run? A refusal whose run shows nothing is listed, to be judged)
      const [shared, copied] = framesBoth(`${name}-as-written`, program0, acts);
      if (shared.join("|") === copied.join("|")) unshown.push(`${name} (${s.name}, kept as ${kn}, written ${wn}): ${a.pasted.length} cop${a.pasted.length === 1 ? "y" : "ies"}, first ${a.pasted[0]}`);
    }
    const md = (frames: string[]) => `# ${name} — ${s.name}, kept as ${kn}, written ${wn}\n\n## Program\n\n\`\`\`rx\n${a.text}\n\`\`\`\n\n## Frames\n\n| instant | action | frame | effect |\n| ------- | ------ | ----- | ------ |\n${["mount", ...acts.map((_, i) => `handler \`a${i}()\``)].map((x, i) => `| ${i} | ${x} | \`${frames[i] ?? "?"}\` | — |`).join("\n")}\n`;
    // the interpreter's frames: run once with none, read what it got
    const r = runScenario(parseScenario(name, md([]), out));
    const frames: string[] = [];
    for (const l of r.lines) { const m = /instant (\d+): (?:expected frame '.*?' effects \[.*?\], got '(.*)' effects \[.*\]|(.*))$/.exec(l); if (m) frames[Number(m[1])] = (m[2] ?? m[3]).trim(); }
    if (frames.length !== acts.length + 1 || frames.some(f => f === undefined)) { console.log(`FAIL ${name}: the interpreter did not run it\n${r.lines.join("\n")}`); process.exitCode = 1; continue; }
    writeFileSync(`${out}${name}.md`, md(frames)); made.push(name);
  }
}
console.log(`${made.length} programs accepted, frames by the interpreter; ${pastedPrograms} of them after ALIASED_STATE's printed copies (${copies} pasted)`);
console.log(`refused as written: ${pastedPrograms}; the sharing shows in the run of ${pastedPrograms - unshown.length}; it does not in ${unshown.length}${unshown.length ? ":" : ""}`);
for (const u of unshown) console.log(`  ${u}`);
const shared = sharing(made.map(name => ({ name })), out);
console.log(`${shared.size ? "FAIL" : "PASS"} sharing: ${made.length - shared.size} of ${made.length} the same frames with every whole kept copied (no accepted keep shows a write)`);
for (const [k, v] of shared) console.log(`  ${k}\n    ${v.split("\n").slice(0, 2).join("\n    ")}`);
if (shared.size) process.exitCode = 1;
const results = new Map(RUNNERS.map(r => [r.id, compiled(r, out)]));
const dv33 = [...(results.get("oracle-dv33")?.keys() ?? [])].filter(k => !results.get("oracle")?.has(k));
for (const k of dv33) results.get("oracle-dv33")!.delete(k);
console.log(`DV-33 oracle-dv33: plain Solid as it is differs on ${dv33.length} of ${made.length} only where a root write is handed a store's proxy`);
for (const [id, fails] of results) {
  console.log(`${fails.size ? "FAIL" : "PASS"} ${id}: ${made.length - fails.size} of ${made.length} the interpreter's frames`);
  for (const [k, v] of [...fails].slice(0, 6)) console.log(`  ${k}\n    ${v.split("\n").slice(0, 2).join("\n    ")}`);
  if (fails.size) process.exitCode = 1;
}
