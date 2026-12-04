// W-1a, ST-2 (re-check 15's F-C, 2026-12-02): what a source's list or record kept somewhere else holds after the source is
// written again — generated, as spellings.ts generates one mistake's forms. Each value (a list of numbers, a list of
// records, a keyed list, a record), kept each way (an item of a list written to a history, of what an updater answers, a
// local kept across the write, the whole value written to another source), then written each way (whole, by an updater,
// at a path of its root, at a path below, written back from the local). The interpreter's frames are the language's
// (ref/src/runtime.ts); each program is then run compiled — by ref/compile/emit.ts and by the crate, in production and
// development — and must show the same frames. F-C was a program of this family that no scenario held: the compiled code
// kept the live store in the history, and every runner agreed with itself.
// Re-check 16's F1 (2026-12-03) was a program of this family too, and this file passed it: the keyed shape was generated,
// but the frames it was held to were the interpreter's, and the interpreter's keyed write changed the kept row in place as
// the store's did — every runner agreed, and all were wrong against W-1a. So what W-1a says is now held apart from any
// runner (`model`): where the list is only ever written whole or by an updater, a kept value is a value — the frames
// are computed here with every keep a deep copy, and the interpreter's must be those. A path write shared (ST-2, until round
// H: since then it copies what another place holds, and ref/sequences.ts holds every kind of write to that model), so its
// frames stay the interpreter's. The keyed shapes that F1 was are generated: a row edited by `map`, a keyed record.
// Re-check 17's F1 (round G, 2026-12-04) was one this file did not generate: a row kept by itself (\`sr := X[0]\`) or inside a
// record (\`tr := { row: X[0] }\`), in a source whose first value is \`null\` — a signal, whose writes the runtimes did not
// read for what they hold. Both keeps are generated now (175 programs, 90 held to the copy model); with the hold taken out
// of the runtime (\`heldSet\` a pass-through) 8 fail in every compiled runner.
//   node --experimental-strip-types --no-warnings ref/aliasing.ts
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseScenario, runScenario } from "./src/scenario.ts";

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
let n = 0, modelled = 0; const made: string[] = [];
for (const s of shapes) {
  const writes: [string, string][] = [["whole", `X := ${s.whole}`], ["updater", `X := ${s.upd}`], ["root", s.root], ...(s.below ? [["below", s.below] as [string, string]] : []), ["back", `let b = X; X := ${s.whole}; X := b`],
    // (an undo: what a history kept written back, after a path write of the list — r12's p53b)
    ["restore", `${s.root}; X := h.length > 0 ? h[h.length - 1] : X`]];
  for (const [kn, keep] of keeps) for (const [wn, write] of writes) {
    // (a keyed source written whole and written back from a local in one handler was a known limit of round E: the kept
    // row is held, so the first write leaves it as it was — generated since round F)
    const X = "x", w = (t: string) => t.replaceAll("X", X);
    const program = `type R = { id: number; n: number }
type O = { n: number; m: { k: number } }
type K = { rows: R[] }
export default component App() {
  source x: ${s.type} ${s.key ? `key ${s.key} ` : ""}:= ${s.init}
  source h: ${s.type}[] := []
  source w: ${s.type} := ${s.other}
  source sr: ${s.rowType} | null := null
  source tr: { row: ${s.rowType} } | null := null
  <p>{${s.show("x")}} ; {h.map(e => ${s.show("e")}).join(" / ")} ; {${s.show("w")}} ; {sr == null ? "-" : ${s.showRow("sr")}} ; {tr == null ? "-" : ${s.showRow("tr.row")}}</p>
}`;
    // the keep and the write in one handler, then each again, then a local kept across a write in one handler
    const acts = [`${w(keep(X, s))}; ${w(write)}`, w(write), `${w(keep(X, s))}`, w(write), `let k = ${X}; ${w(write)}; h := [...h, k]`, w(write)];
    const name = `S-alias-gen-${++n}`;
    const md = (frames: string[]) => `# ${name} — ${s.name}, kept as ${kn}, written ${wn}\n\n## Program\n\n\`\`\`rx\n${program}\n\`\`\`\n\n## Frames\n\n| instant | action | frame | effect |\n| ------- | ------ | ----- | ------ |\n${["mount", ...acts.map(a => `handler \`${a}\``)].map((a, i) => `| ${i} | ${a} | \`${frames[i] ?? "?"}\` | — |`).join("\n")}\n`;
    // the interpreter's frames: run once with none, read what it got
    const r = runScenario(parseScenario(name, md([]), out));
    const frames: string[] = [];
    for (const l of r.lines) { const m = /instant (\d+): (?:expected frame '.*?' effects \[.*?\], got '(.*)' effects \[.*\]|(.*))$/.exec(l); if (m) frames[Number(m[1])] = (m[2] ?? m[3]).trim(); }
    if (frames.length !== acts.length + 1 || frames.some(f => f === undefined)) { console.log(`FAIL ${name}: the interpreter did not run it\n${r.lines.join("\n")}`); process.exitCode = 1; continue; }
    // W-1a, held apart from the interpreter: with whole writes only, every keep is a value
    if (wn === "whole" || wn === "updater" || wn === "back") {
      const js = (t: string) => t.replaceAll("str(", "String(").replaceAll("==", "===");
      const ev = (t: string, x: unknown) => new Function("X", `return (${js(t)})`)(x);
      const show = new Function("x", `return ${js(s.show("x"))}`) as (x: unknown) => string;
      const showRow = new Function("x", `return ${js(s.showRow("x"))}`) as (x: unknown) => string, rowOf = new Function("X", `return ${js(s.row)}`) as (x: unknown) => unknown;
      let x = ev(s.init, null), h: unknown[] = [], wv = ev(s.other, null), sv: unknown = null, tv: { row: unknown } | null = null;
      const wr = () => { x = wn === "whole" ? ev(s.whole, x) : wn === "updater" ? (ev(s.upd, null) as (v: unknown) => unknown)(structuredClone(x)) : x; };
      const kp = (v: unknown) => { if (kn === "whole") wv = structuredClone(v); else if (kn === "row") sv = structuredClone(rowOf(v)); else if (kn === "in-record") tv = { row: structuredClone(rowOf(v)) }; else h = [...h, structuredClone(v)]; };
      const fr = () => `${show(x)} ; ${h.map(show).join(" / ")} ; ${show(wv)} ; ${sv == null ? "-" : showRow(sv)} ; ${tv == null ? "-" : showRow(tv.row)}`;
      const want = [fr()];
      { const k = x; wr(); kp(k); want.push(fr()); } wr(); want.push(fr()); kp(x); want.push(fr()); wr(); want.push(fr());
      { const k = structuredClone(x); wr(); h = [...h, k]; want.push(fr()); } wr(); want.push(fr());
      modelled++;
      const bad = want.findIndex((f, i) => f.replace(/\s+/g, " ").trim() !== frames[i].replace(/\s+/g, " ").trim());
      if (bad >= 0) { console.log(`FAIL ${name} (${s.name}, kept as ${kn}, written ${wn}): W-1a — instant ${bad}: a kept value is ${JSON.stringify(want[bad])}, the interpreter shows ${JSON.stringify(frames[bad])}`); process.exitCode = 1; continue; }
    }
    writeFileSync(`${out}${name}.md`, md(frames)); made.push(name);
  }
}
console.log(`${made.length} programs, frames by the interpreter; ${modelled} of them written whole only, where the interpreter's frames are W-1a's (every keep a value)`);
const here = fileURLToPath(new URL(".", import.meta.url));
for (const [label, env, conds] of [["ref, production", {}, ["--conditions=browser"]], ["ref, development", {}, ["--conditions=browser", "--conditions=development"]], ["crate, production", { RX_CRATE: "1", RX_BUILT: "1" }, ["--conditions=browser"]], ["crate, development", { RX_CRATE: "1", RX_BUILT: "1" }, ["--conditions=browser", "--conditions=development"]]] as const) {
  let text = "";
  try { text = execFileSync(process.execPath, ["--experimental-strip-types", "--no-warnings", ...conds, "compile/run.ts"], { cwd: here, env: { ...process.env, ...env, RX_SCENARIOS: out }, maxBuffer: 1 << 28 }).toString(); }
  catch (e) { text = String((e as { stdout?: Buffer }).stdout ?? e); }
  const fails = text.split("\n").filter(l => l.startsWith("FAIL") || l.includes("✗")), passed = text.split("\n").filter(l => l.startsWith("PASS S-")).length;
  console.log(`${fails.length || passed !== made.length ? "FAIL" : "PASS"} compiled (${label}): ${passed} of ${made.length} the interpreter's frames`);
  for (const l of fails.length || passed === made.length ? fails : text.split("\n").slice(-12)) console.log(`  ${l}`);
  if (fails.length || passed !== made.length) process.exitCode = 1;
}
