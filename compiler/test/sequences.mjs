// 06 ST-2, ST-2d, ST-4a (round H, re-check 18's F1; Simplify S1, 2026-12-11): ref/sequences.ts's generated sequences in
// Chromium, through the browser runtime (rt-web.ts) as an app ships it, in Solid's development and production builds. For
// each shape (a keyed list, an unkeyed one, a keyed list of rows that hold a keyed list) one program holds every
// operation: checked by ref's checker, each ALIASED_STATE's printed copy pasted as printed until it is accepted (both
// checkers must then accept it, alike, and the copies are counted), each operation made a button's handler — so the
// crate's emitter compiles each as an app's handler — and served once per build; each sequence is replayed on a fresh
// page, clicked step by step, and every frame must be the interpreter's for that program (the stores shared, as Solid's:
// ref/sequences.ts holds the interpreter to plain Solid and to every compiled runner). A development build must say
// nothing either: no IMMUTABLE_UPDATE_IN_STORE (r18's F5), no error.
//   node --experimental-strip-types --no-warnings compiler/test/sequences.mjs [--seed n] [--count n] [--long]
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url)), repo = path.resolve(here, "../..");
const { ws, workspace, both, Runner } = await import(pathToFileURL(path.join(repo, "bench/harness.mjs")).href);
const { program, draw, opsFor, accept, asButtons, framesOf } = await import(pathToFileURL(path.join(repo, "ref/sequences.ts")).href);
const args = process.argv.slice(2), opt = (f, d) => { const i = args.indexOf(f); return i < 0 ? d : args[i + 1]; };
const long = args.includes("--long");
const seed = Number(opt("--seed", long ? String(Date.now() % 1e9) : "1")), count = Number(opt("--count", long ? "300" : "60"));
// (--random n: n more per shape from a seed of the clock, printed: reproduced with --seed <it> --count n)
const extra = Number(opt("--random", "0")), seed2 = Date.now() % 1e9;
workspace();
const root = path.join(ws, "sequences"); rmSync(root, { recursive: true, force: true }); mkdirSync(root, { recursive: true });
const rng = s => () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const norm = s => String(s).replace(/\s+/g, " ").trim();
let pass = 0, fail = 0; const t0 = Date.now();
const check = (name, ok, got) => { ok ? pass++ : fail++; if (!ok || process.env.VERBOSE) console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n    ${String(typeof got === "string" ? got : JSON.stringify(got)).slice(0, 1200)}`}`); return ok; };
console.log(`sequences in Chromium: seed ${seed}, ${count} per shape${extra ? `; ${extra} per shape more from seed ${seed2}` : ""}`);
for (const shape of ["keyed", "plain", "nested"]) {
  const all = opsFor(shape).map(o => o.id), r = rng(seed + shape.length);
  const a = accept(program(shape, all));
  if (!check(`${shape}: the program of every operation accepted after its printed copies`, !a.refused, a.refused)) continue;
  console.log(`${shape}: ${a.pasted.length} printed cop${a.pasted.length === 1 ? "y" : "ies"} pasted`);
  const src = asButtons(a.text);
  const dir = path.join(root, shape); mkdirSync(dir, { recursive: true }); writeFileSync(path.join(dir, "main.rx"), src);
  const v = both(path.join(dir, "main.rx"));
  if (!check(`${shape}: the program of every operation, each a button's handler, accepted by both checkers, alike`, v.agree && !v.crate.diagnostics.length && !v.ref.diagnostics.length, `crate: ${v.crate.diagnostics.map(d => `${d.code}@${d.line} ${d.message.slice(0, 200)}`).join(" | ")} / ref: ${v.ref.diagnostics.map(d => `${d.code}@${d.line}`).join(",")}`)) continue;
  const seqs = []; const seen = new Set();
  for (let i = 0; i < count; i++) { const q = draw(shape, r); if (!seen.has(q.join())) { seen.add(q.join()); seqs.push(q); } }
  { const r2 = rng(seed2 + shape.length); for (let i = 0; i < extra; i++) { const q = draw(shape, r2); if (!seen.has(q.join())) { seen.add(q.join()); seqs.push(q); } } }
  for (const production of [false, true]) {
    const build = production ? "production" : "development";
    const h = new Runner(dir, "main.rx", undefined, { production });
    let bad = 0;
    try {
      const base = await h.serve(); const page = await h.open(base);
      for (const q of seqs) {
        const before = h.problems.length;
        await page.goto(base + "/"); await page.waitForFunction(() => window.__mounted && document.querySelector(".out"), null, { timeout: 10000 });
        const got = await page.evaluate(async (ids) => {
          const tick = () => new Promise(res => setTimeout(res, 0)), out = [];
          await tick(); out.push(document.querySelector(".out").textContent);
          for (const id of ids) { document.querySelector(`.o_${id}`).click(); await tick(); await tick(); out.push(document.querySelector(".out").textContent); }
          return out;
        }, q);
        const want = framesOf(a.text, shape, q, path.join(dir, "frames"));
        const at = want.findIndex((w, i) => norm(w) !== norm(got[i]));
        const said = h.problems.slice(before);
        if (at >= 0 || said.length) { bad++; check(`${shape} (${build}): ${q.join(", ")}`, false, at >= 0 ? `step ${at}${at ? ` (${q[at - 1]})` : ""}: the interpreter shows ${JSON.stringify(norm(want[at]))}, the page ${JSON.stringify(norm(got[at]))}` : `the console: ${said.join(" | ")}`); }
        else pass++;
      }
    } catch (e) { check(`${shape} (${build}): the run`, false, String(e?.stack ?? e).slice(0, 600)); }
    finally { await h.close().catch(() => {}); }
    console.log(`${bad ? "FAIL" : "PASS"} ${shape} (${build}): ${seqs.length - bad} of ${seqs.length} sequences the interpreter's frames, nothing said in the console`);
  }
}
console.log(`\n${pass} passed, ${fail} failed (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
process.exit(fail ? 1 : 0);
