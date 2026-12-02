// 06 AC-1n (2026-12-02, re-check 15's F-A): a closure a handler gives to what calls it later — a promise's `.then`, a JS
// fn's parameter declared `handler` — wrote a source when the call came back, and of two clicks the older answer showed,
// in both builds (r15's p03, p41). Each is refused by both checkers with one message, its printed form pasted as printed:
// accepted, and the last click shows in development and production. Beside them what stays accepted: a functional write
// in such a callback, a callback an effect's apply hands out (round A's rule, p38).
//   node compiler/test/callbacks.mjs
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ws, workspace, both, Runner } from "../../bench/harness.mjs";

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");
workspace();
const root = path.join(ws, "callbacks"); rmSync(root, { recursive: true, force: true }); mkdirSync(root, { recursive: true });
let pass = 0, fail = 0;
const check = (name, ok, got) => { ok ? pass++ : fail++; console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n    ${String(typeof got === "string" ? got : JSON.stringify(got)).slice(0, 900)}`}`); return !!ok; };
const sleep = ms => new Promise(res => setTimeout(res, ms));
const codes = r => r.diagnostics.map(d => d.code);
const show = r => `crate: ${codes(r.crate).join(",") || "accepted"} / ref: ${codes(r.ref).join(",") || "accepted"} — ${r.crate.diagnostics.map(d => d.message).join(" | ").slice(0, 600)}`;
const { TSCONFIG_TEXT } = await import("./pasted-cases.mjs");
const tsc = dir => { writeFileSync(path.join(dir, "tsconfig.json"), TSCONFIG_TEXT); const r = spawnSync(process.execPath, [path.join(repo, "tooling/rx-language-server/bin/tsc.js"), "-p", "."], { cwd: dir, encoding: "utf8", timeout: 300000 }); return { status: r.status, out: `${r.stdout}${r.stderr}` }; };
const API = {
  "api.js": `export const load = (v, ms) => new Promise((r) => setTimeout(() => r(v), ms))
export const after = (v, ms, cb) => { setTimeout(() => cb(v), ms) }
`,
  "api.d.rx": `export fn load(v: string, ms: number): Promise<string>
export fn after(v: string, ms: number, cb: handler (v: string) => void): void
`,
};
const stage = (name, src) => {
  const dir = path.join(root, name); rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  cpSync(path.join(repo, "std/package.json"), path.join(dir, "node_modules/@reactivescript/std/package.json"));
  cpSync(path.join(repo, "std/src"), path.join(dir, "node_modules/@reactivescript/std/src"), { recursive: true });
  for (const [f, text] of Object.entries({ ...API, "main.rx": src })) writeFileSync(path.join(dir, f), text);
  return [dir, both(path.join(dir, "main.rx"))];
};
// ann answers in 300 ms, bob (clicked 30 ms later) in 20: the last click is bob's
const TWO = `(async () => { const b = document.querySelectorAll(".out button"); b[0].click(); await new Promise((r) => setTimeout(r, 30)); b[1].click() })()`;
async function run(dir, production) {
  const h = new Runner(dir, "main.rx", undefined, { production });
  try {
    const page = await h.open(await h.serve()); await sleep(300);
    await page.evaluate(TWO); await sleep(700);
    return { seen: (await Promise.race([h.text(page, ".out p"), sleep(3000).then(() => "<no answer in 3 s>")])).trim(), problems: [...h.problems] };
  } catch (e) { return { seen: `run threw: ${String(e.message ?? e).slice(0, 200)}`, problems: [...h.problems] }; }
  finally { await h.close().catch(() => {}); }
}
const app = (imports, a, b) => `${imports}export default component App() {
  source shown := "none"
  source log: string[] := []
  <div class="out">
    <button onClick={() => { ${a} }}>ann</button>
    <button onClick={() => { ${b} }}>bob</button>
    <p>{shown}{log.join(",")}</p>
  </div>
}
`;
const IMP = `import { load, after } from "./api.js"\n`;
const REFUSED = [
  ["then", "a promise's `.then` writes the panel (p03)", `load("ann", 300).then(r => { shown := r })`, `load("bob", 20).then(r => { shown := r })`],
  ["then-catch", "`.then(…).catch(…)`", `load("ann", 300).then(r => { shown := r }).catch(e => { shown := "failed" })`, `load("bob", 20).then(r => { shown := r }).catch(e => { shown := "failed" })`],
  ["handler-callback", "a JS fn's `handler` callback writes the panel (p41)", `after("ann", 300, v => { shown := v })`, `after("bob", 20, v => { shown := v })`],
];
for (const [name, what, a, b] of REFUSED) {
  const [, r] = stage(name, app(IMP, a, b));
  const msgs = r.crate.diagnostics.map(d => d.message);
  if (!check(`${name}: ${what} — LATE_CALLBACK_WRITE twice, both checkers, the same messages`, r.agree && codes(r.crate).join() === "LATE_CALLBACK_WRITE,LATE_CALLBACK_WRITE" && JSON.stringify(msgs) === JSON.stringify(r.ref.diagnostics.map(d => d.message)), show(r))) continue;
  // the printed form, pasted where the statement was (and the import it names, where it names one)
  const fix = msgs.map(m => /write `([^`]*)` in place of `([^`]*)`/.exec(m));
  if (!check(`${name}: each message prints the statement to write`, fix.every(Boolean), msgs)) continue;
  const imp = msgs.map(m => /\(with `(import [^`]*)`\)/.exec(m)?.[1]).find(Boolean);
  let src = app(IMP + (imp ? imp + "\n" : ""), a, b); for (const f of fix) src = src.replace(f[2], f[1]);
  const [dir, r2] = stage(`${name}-pasted`, src);
  if (!check(`${name}, pasted: accepted by both checkers`, r2.agree && !r2.crate.diagnostics.length && !r2.ref.diagnostics.length, show(r2))) continue;
  { const t = tsc(dir); check(`${name}, pasted: rx-tsc clean (the README's tsconfig)`, t.status === 0 && !/error/.test(t.out), t.out.slice(0, 600)); }
  for (const production of [false, true]) {
    const got = await run(dir, production);
    check(`${name}, pasted (${production ? "production" : "development"}): the last click shows`, got.seen === "bob" && !got.problems.length, got);
  }
}
// re-check 15 (C2): TWO_ASYNC_WRITERS printed a pattern (\`action loadShown(which: string) { … }\`); where the two actions
// differ only in literals the one action is printed whole, with each call — pasted as printed, the last click shows
{
  const src = `import { load } from "./api.js"
export default component App() {
  source shown := "none"
  action showUser() { try { let r = await load("ann", 300); shown := r } catch (e) { } }
  action showTeam() { try { let r = await load("bob", 20); shown := r } catch (e) { } }
  <div class="out">
    <button onClick={() => { showUser() }}>ann</button>
    <button onClick={() => { showTeam() }}>bob</button>
    <p>{shown}</p>
  </div>
}
`;
  const [, r] = stage("two-actions", src), m = r.crate.diagnostics[0]?.message ?? "";
  if (check("two-actions: TWO_ASYNC_WRITERS, both checkers, one message", r.agree && codes(r.crate).join() === "TWO_ASYNC_WRITERS" && m === r.ref.diagnostics[0]?.message, show(r))) {
    const x = /`(action [^`]*)` in place of the actions (\w+) and (\w+), and `([^`]*)` where `\w+\(\)` is called, `([^`]*)` where/.exec(m);
    if (check("two-actions: the one action printed whole, with each call", !!x, m)) {
      const lines = src.split("\n").filter(l => !l.includes(`action ${x[2]}()`) && !l.includes(`action ${x[3]}()`));
      lines.splice(3, 0, `  ${x[1]}`);
      const pasted = lines.join("\n").replace(`${x[2]}()`, x[4]).replace(`${x[3]}()`, x[5]);
      const [dir, r2] = stage("two-actions-pasted", pasted);
      if (check("two-actions, pasted: accepted by both checkers", r2.agree && !r2.crate.diagnostics.length && !r2.ref.diagnostics.length, show(r2) + "\n" + pasted)) {
        { const t = tsc(dir); check("two-actions, pasted: rx-tsc clean", t.status === 0 && !/error/.test(t.out), t.out.slice(0, 600)); }
        for (const production of [false, true]) { const got = await run(dir, production); check(`two-actions, pasted (${production ? "production" : "development"}): the last click shows`, got.seen === "bob" && !got.problems.length, got); }
      }
    }
  }
}
// what stays accepted
const KEPT = [
  ["then-functional", "a `.then` that appends functionally: both land", `load("ann", 300).then(r => { log := v => [...v, r] })`, `load("bob", 20).then(r => { log := v => [...v, r] })`, "nonebob,ann"],
];
for (const [name, what, a, b, want] of KEPT) {
  const [dir, r] = stage(name, app(IMP, a, b));
  if (!check(`${name}: ${what} — accepted by both checkers`, r.agree && !r.crate.diagnostics.length && !r.ref.diagnostics.length, show(r))) continue;
  for (const production of [false, true]) { const got = await run(dir, production); check(`${name} (${production ? "production" : "development"}): ends on ${JSON.stringify(want)}`, got.seen === want && !got.problems.length, got); }
}
{ const [, r] = stage("effect-then", `import { load } from "./api.js"
export default component App() {
  source q := "a"
  source shown := "none"
  effect (q) { load($0, 10).then(r => { shown := r }) }
  <div class="out"><button onClick={() => { q := "b" }}>b</button><p>{shown}</p></div>
}
`); check("effect-then: a callback an effect's apply hands out (p38) — accepted by both checkers", r.agree && !r.crate.diagnostics.length && !r.ref.diagnostics.length, show(r)); }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
