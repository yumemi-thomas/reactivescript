// The review after the evaluator was taken out (2026-12-16): what ref/soundness/followup.mjs's programs do in Chromium.
// Each program is compiled by the crate and driven by two clicks; its fault, when it has one, is looked for at run time:
//   callback  a promise that rejects with nothing to handle it: `unhandledrejection`
//   list      a list that someone else holds (rendered, kept by JS, or a JS object's own) changed in place, or a list the
//             screen should show as it was when it was given
//   update    two clicks before the first is answered send the same id
// The compiler refuses the faulty programs, so by default this checks that they are refused and that the valid ones run as
// meant. To see the faults themselves, give it a compiler that accepts them (the crate from before 2026-12-16's review):
//
//   node compiler/test/followup.mjs [filter]
//   RXC=<an rxc from before> node compiler/test/followup.mjs     every fault compiled must show itself
//
// A program that is refused is counted apart: it is no evidence about run time.
// Needs the crate's release build, runtime/dist, ref/node_modules and Playwright's Chromium.
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { cpSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import all from "../../ref/soundness/followup.mjs";
import listed from "../../ref/soundness/known-refusals.json" with { type: "json" };

const here = path.dirname(fileURLToPath(import.meta.url)), repo = path.resolve(here, "../..");
const { build } = createRequire(path.join(repo, "runtime/package.json"))("esbuild");
const { chromium } = createRequire(import.meta.url)("playwright");
const before = !!process.env.RXC, rxc = path.resolve(process.env.RXC ?? path.join(repo, "compiler/target/release/rxc"));
const cases = all.filter(c => !process.argv[2] || c.id.includes(process.argv[2]));

const ws = path.join(here, `.out/followup${before ? "-before" : ""}`); rmSync(ws, { recursive: true, force: true });
mkdirSync(path.join(ws, "node_modules/@reactivescript/runtime"), { recursive: true });
for (const d of readdirSync(path.join(repo, "ref/node_modules")).filter(f => !f.startsWith("."))) symlinkSync(path.join(repo, "ref/node_modules", d), path.join(ws, "node_modules", d), "dir");
cpSync(path.join(repo, "runtime/package.json"), path.join(ws, "node_modules/@reactivescript/runtime/package.json"));
cpSync(path.join(repo, "runtime/dist"), path.join(ws, "node_modules/@reactivescript/runtime/dist"), { recursive: true });
writeFileSync(path.join(ws, "package.json"), JSON.stringify({ type: "module" }));

// What the page records. A list is held once a view has joined it, or once JS kept it or handed out its own: it must be the
// same after each click; a list the screen joins again is shown as it is now. (`join` is how these programs render one.)
const record = `globalThis.__f = { dropped: [], sent: [], handled: 0, held: [] };
addEventListener("unhandledrejection", e => { __f.dropped.push(String(e.reason && e.reason.message || e.reason)); e.preventDefault(); });
const join = Array.prototype.join;
__f.hold = (who, xs) => { if (!__f.held.some(h => h.xs === xs)) __f.held.push({ who, xs, was: join.call(xs, ",") }); return xs; };
Array.prototype.join = function (...a) { if (this.every(x => typeof x === "string")) { __f.hold("the screen", this); for (const h of __f.held) if (h.xs === this && h.who === "the screen") h.was = join.call(this, ","); } return join.apply(this, a); };
__f.changed = () => __f.held.filter(h => join.call(h.xs, ",") !== h.was).map(h => h.who + "'s list: " + h.was + " -> " + join.call(h.xs, ","));`;
const api = `import "./record.js";
export class Refused extends Error { constructor() { super("refused"); this.name = "Refused"; } }
export const save = () => new Promise((_, no) => setTimeout(() => no(new Refused()), 5));
export const quiet = () => {};
export const register = x => { for (const f of typeof x === "function" ? [x] : Object.keys(x).map(k => x[k])) if (typeof f === "function") f(); };
export const later = f => { f(); };
export const takes = o => { o.run().catch(() => { __f.handled++; }); };
const button = f => { const b = document.createElement("button"); b.textContent = "js"; b.addEventListener("click", f); return b; };
export const Panel = props => button(() => { props.onSave(); });
export const Form = props => button(() => { props.onSubmit().catch(() => { __f.handled++; }); });
const own = () => __f.hold("JavaScript", ["z", "a"]), cache = own();
export const keep = xs => { __f.hold("JavaScript", xs); };
export const table = () => ({ filter: () => cache, slice: () => cache, concat: () => cache, all: () => cache, sort: () => {} });
export const feed = () => ({ forEach: f => { setTimeout(() => f("late"), 10); } });
export const names = () => cache;
export const send = n => { __f.sent.push(typeof n === "object" ? JSON.stringify(n) : String(n)); return new Promise(ok => setTimeout(() => ok("."), 60)); };
export const log = () => {};
`;
// what the screen shows after two clicks when the program does what it says
const shows = {
  "list: a named callback keeps the whole list": "a", "list: a rest callback keeps the whole list": "a",
  "list: an awaited list is the list": "a", "list: an awaited list is the list, after a pause": "a",
  "list: an any's forEach may run later": "",
  "list: a callback that reads the item only": "a", "list: a callback that reads the whole list": "a,b",
  "list: a local closure that fills a list": "a,b", "list: a copy a fn of the module makes": "-,b,b",
  "list: a copy of a JS object's own filter": "a,z",
};
const sends = { "update: read by latest": ["1", "2"], "update: a guard": ["1", "1"], "update: a log": ["1", "1"], "update: a message of the value before": ["1", "1"], "update: another field": ["1", "1"] };
// the fault is in what an exported function does to its JavaScript caller's list: it is put in a module, and the page calls it
const called = { "list: an exported fn given JavaScript's list, NonNullable": "newest", "list: an exported fn given JavaScript's list, Iterable": "newest" };

// refused as JavaScript has it, and harmless as compiled: a template prints a record as JSON and never calls its `toString`
const harmless = new Set(["callback: a prop read as a string"]);
// valid programs the checkers are known to refuse (ref/soundness/known-refusals.json)
const known = c => listed.cases.includes(`followup: ${c.id}`) || `followup: ${c.id}` in listed.syntax;

const browser = await chromium.launch();
const out = { shown: 0, meant: 0, refused: 0, failed: 0 };
const fail = (c, why) => { out.failed++; console.log(`✗ ${c.id}: ${why}`); };
for (const [i, c] of cases.entries()) {
  const dir = path.join(ws, `c${i}`); mkdirSync(dir, { recursive: true });
  const files = { ...c.files }, fn = called[c.id];
  if (fn) files["/app/main.rx"] = files["/app/main.rx"].replace(/^export fn .*$/m, decl => { files["/app/lib.rx"] = `${decl}\n`; return `import { ${fn} } from "./lib.rx"`; });
  for (const [p, text] of Object.entries(files)) writeFileSync(path.join(dir, p.replace("/app/", "")), text);
  writeFileSync(path.join(dir, "record.js"), `${record}\n`);
  writeFileSync(path.join(dir, "api.js"), api);
  const faulty = c.want !== "accepted";
  let app;
  try { app = JSON.parse(execFileSync(rxc, ["app", "main.rx", "--target", "dom"], { cwd: dir, maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] })); } catch (e) { app = { said: String(e.stdout || e.stderr) }; }
  if (!app.modules || !Object.keys(app.modules).length) {
    if (!faulty && !before && !known(c)) fail(c, `a valid program is refused: ${(app.said ?? JSON.stringify(app)).slice(0, 600)}`);
    else { out.refused++; if (process.env.VERBOSE) console.log(`- ${c.id}: refused, not run`); }
    continue;
  }
  if (faulty && !before) { fail(c, "a faulty program is accepted"); continue; }
  for (const [p, m] of Object.entries(app.modules)) writeFileSync(`${p}.js`, m.code.replace(/from "(\.[^"]*\.rx)"/g, 'from "$1.js"'));
  writeFileSync(path.join(dir, "entry.js"), `import "./record.js";
import { createApp } from "@reactivescript/runtime/web";
import main from "./main.rx.js";${fn ? `\nimport lib from "./lib.rx.js";` : ""}
const app = createApp({ root: document.getElementById("app") }); app.mount(main(app));${fn ? `\nglobalThis.__call = xs => app.module(lib, lib).${fn}(xs);` : ""}`);
  try { await build({ entryPoints: [path.join(dir, "entry.js")], bundle: true, outfile: path.join(dir, "app.js"), format: "iife", platform: "browser", conditions: ["browser", "development"], logLevel: "silent" }); }
  catch (e) { fail(c, `not bundled: ${e.message.slice(0, 300)}`); continue; }
  const page = await browser.newPage(); const errors = []; page.on("pageerror", e => errors.push(e.message));
  await page.setContent('<div id="app"></div>'); await page.addScriptTag({ path: path.join(dir, "app.js") }); await page.waitForTimeout(20);
  // two clicks, the second before the first is answered but after its changes are shown
  const changed = [];
  for (let k = 0; k < 2; k++) if (await page.locator("button").count()) { await page.locator("button").first().click(); await page.waitForTimeout(15); changed.push(...await page.evaluate(() => __f.changed())); }
  await page.waitForTimeout(90);
  if (fn) await page.evaluate(() => { __call(__f.hold("JavaScript", ["z", "a"])); });
  const text = (await page.innerText("#app")).trim();
  const got = await page.evaluate(() => ({ dropped: __f.dropped, sent: __f.sent, changed: __f.changed() }));
  await page.close();
  const kind = c.id.split(":")[0], faults = [];
  if (got.dropped.length) faults.push(`unhandled rejection: ${got.dropped.join(", ")}`);
  if (kind === "list") { faults.push(...new Set([...changed, ...got.changed])); if (shows[c.id] !== undefined && text !== shows[c.id]) faults.push(`shows "${text}", not "${shows[c.id]}"`); }
  if (kind === "update") {
    if (faulty && new Set(got.sent).size < got.sent.length) faults.push(`two clicks sent ${got.sent.join(" and ")}`);
    if (!faulty && JSON.stringify(got.sent) !== JSON.stringify(sends[c.id])) faults.push(`sent ${got.sent.join(",")}, not ${sends[c.id]}`);
  }
  if (errors.length && !faulty) faults.push(`threw ${errors.join("; ")}`);
  if (harmless.has(c.id)) { if (faults.length) fail(c, faults.join("; ")); else { out.meant++; console.log(`✓ compiled, and harmless at run time: ${c.id}`); } }
  else if (faulty) { if (faults.length) { out.shown++; console.log(`✓ the fault shows: ${c.id}: ${faults.join("; ")}`); } else fail(c, `compiled, and no fault seen ("${text}"${errors.length ? `, threw ${errors.join("; ")}` : ""})`); }
  else if (faults.length) fail(c, faults.join("; "));
  else { out.meant++; console.log(`✓ runs as meant: ${c.id}`); }
}
await browser.close();
console.log(`${out.shown} faults shown, ${out.meant} valid programs run as meant, ${out.refused} refused and not run, ${out.failed} failed`);
process.exit(out.failed ? 1 : 0);
