// 06 AC-1l (2026-12-02, re-check 12's N12-1): an answer is written by the run that asked last. A search box written as an
// action per keystroke (p42), or as an effect whose callback writes the results (p41), showed the older query's answer
// when it landed last, in both builds, with nothing said. Here each must end on the answer to the last query, in Solid's
// development and production builds. Beside them, what must land as before: writes that read the source they write (a
// count, a list appended to: every run's lands, whatever order they land in), a path written from an answer, and a
// write of an answer that reads another source too.
// RACES_TOOLS=<a checkout> runs another checkout's compiler and runtime over the same programs: the positive control
// (066c21a6 ends both races on the older answer). Needs what bench/run.mjs needs.   node compiler/test/races.mjs [filter]
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const TOOLS = process.env.RACES_TOOLS ? path.resolve(process.env.RACES_TOOLS) : path.resolve(here, "../..");
const { ws, workspace, both, Runner } = await import(pathToFileURL(path.join(TOOLS, "bench/harness.mjs")).href);
if (!process.env.RACES_TOOLS) workspace();
const root = path.join(ws, "races"); rmSync(root, { recursive: true, force: true }); mkdirSync(root, { recursive: true });
const filter = process.argv[2];
let pass = 0, fail = 0;
const check = (name, ok, got) => { ok ? pass++ : fail++; console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n    ${String(typeof got === "string" ? got : JSON.stringify(got)).slice(0, 900)}`}`); return ok; };
const sleep = ms => new Promise(res => setTimeout(res, ms));
const show = r => `crate: ${r.crate.diagnostics.map(d => `${d.code}@${d.line}`).join(",") || "accepted"} / ref: ${r.ref.diagnostics.map(d => `${d.code}@${d.line}`).join(",") || "accepted"}`;
const stage = (name, files) => {
  const dir = path.join(root, name); mkdirSync(dir, { recursive: true });
  for (const [f, text] of Object.entries(files)) writeFileSync(path.join(dir, f), text);
  const r = both(path.join(dir, "main.rx"));
  return check(`${name}: accepted by both checkers`, r.agree && !r.crate.diagnostics.length && !r.ref.diagnostics.length, `${show(r)} ${r.crate.diagnostics.map(d => d.message).join(" | ").slice(0, 500)}`) ? dir : null;
};
// the first query answers in 300 ms, the second in 50: the older answer lands last
const SEARCH = {
  "search.js": `export const search = (q) => new Promise((r) => setTimeout(() => r(["answer to " + q]), q.length == 1 ? 300 : 50))
export const searchLater = (q, done) => { setTimeout(() => done(["answer to " + q]), q.length == 1 ? 300 : 50) }
export const save = (x) => new Promise((r) => setTimeout(() => r(x), x == "slow" ? 300 : 50))
`,
  "search.d.rx": `export fn search(q: string): Promise<string[]>
export fn searchLater(q: string, done: handler (r: string[]) => void): void
export fn save(x: string): Promise<string>
`,
};
// two keystrokes 10 ms apart, as the review typed them
const TYPE = `(async () => { const i = document.querySelector(".q"); i.value = "a"; i.dispatchEvent(new Event("input", { bubbles: true })); await new Promise((r) => setTimeout(r, 10)); i.value = "ap"; i.dispatchEvent(new Event("input", { bubbles: true })) })()`;
const BOTH = `(async () => { document.querySelector(".s").click(); await new Promise((r) => setTimeout(r, 10)); document.querySelector(".f").click() })()`;
// [name, what, files, the page's script, the frame it ends on]
const CASES = [
  ["action-race", "an action per keystroke that writes what it awaited (p42)", { ...SEARCH, "main.rx": `import { search } from "./search.js"
export default component App() {
  source q := ""
  source results: string[] := []
  action find(s: string) {
    try {
      let r = await search(s)
      results := r
    } catch (e) { }
  }
  <div class="out"><input class="q" value={q} onInput={(e) => { let v = e.target.value; q := v; find(v) }} />{q}: {results.join(",")}</div>
}
` }, TYPE, "ap: answer to ap"],
  ["action-race-field", "the same, writing a field of the answer", { ...SEARCH, "main.rx": `import { search } from "./search.js"
export default component App() {
  source q := ""
  source n := 0
  action find(s: string) {
    try {
      let r = await search(s)
      n := r.length + s.length
    } catch (e) { }
  }
  <div class="out"><input class="q" value={q} onInput={(e) => { let v = e.target.value; q := v; find(v) }} />{q}: {n}</div>
}
` }, TYPE, "ap: 3"],
  ["effect-callback-race", "an effect whose `handler` callback writes the results (p41)", { ...SEARCH, "main.rx": `import { searchLater } from "./search.js"
export default component App() {
  source q := ""
  source results: string[] := []
  effect (q) { if ($0 != "") { searchLater($0, (r) => { results := r }) } }
  <div class="out"><input class="q" value={q} onInput={(e) => { q := e.target.value }} />{q}: {results.join(",")}</div>
}
` }, TYPE, "ap: answer to ap"],
  ["appended", "two runs that append what they awaited: both land, the later first", { ...SEARCH, "main.rx": `import { save } from "./search.js"
export default component App() {
  source saved: string[] := []
  action add(x: string) {
    try {
      let r = await save(x)
      saved := [...saved, r]
    } catch (e) { }
  }
  <div class="out"><button class="s" onClick={() => { add("slow") }}>s</button><button class="f" onClick={() => { add("fast") }}>f</button>{saved.join(",")}</div>
}
` }, BOTH, "sffast,slow"],
  ["counted", "two runs that count after their awaits: both land", { ...SEARCH, "main.rx": `import { save } from "./search.js"
export default component App() {
  source n := 0
  action add(x: string) {
    try {
      let r = await save(x)
      n := n + r.length
    } catch (e) { }
  }
  <div class="out"><button class="s" onClick={() => { add("slow") }}>s</button><button class="f" onClick={() => { add("fast") }}>f</button>{n}</div>
}
` }, BOTH, "sf8"],
  ["with-another-source", "a write of an answer that reads another source too: it lands as before, last", { ...SEARCH, "main.rx": `import { save } from "./search.js"
export default component App() {
  source tag := "#"
  source last := ""
  action add(x: string) {
    try {
      let r = await save(x)
      last := tag + r
    } catch (e) { }
  }
  <div class="out"><button class="s" onClick={() => { add("slow") }}>s</button><button class="f" onClick={() => { add("fast") }}>f</button>{last}</div>
}
` }, BOTH, "sf#slow"],
];
async function run(dir, script, production) {
  const h = new Runner(dir, "main.rx", undefined, { production });
  try {
    const page = await h.open(await h.serve()); await sleep(300);
    await page.evaluate(script); await sleep(700);
    return { seen: await Promise.race([h.text(page, ".out"), sleep(3000).then(() => "<no answer in 3 s>")]), problems: [...h.problems] };
  } catch (e) { return { seen: `run threw: ${String(e.message ?? e).slice(0, 200)}`, problems: [...h.problems] }; }
  finally { await h.close().catch(() => {}); }
}
for (const [name, what, files, script, want] of CASES) {
  if (filter && !name.includes(filter)) continue;
  const dir = stage(name, files); if (!dir) continue;
  for (const production of [false, true]) {
    const r = await run(dir, script, production);
    check(`${name} (${production ? "production" : "development"}): ${what} — ends on ${JSON.stringify(want)}, nothing said`, r.seen === want && !r.problems.length, r);
  }
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
