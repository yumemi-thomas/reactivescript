// CP-4f, AC-7a (2026-12-16): a compiled module and a runtime that do not belong together say so when the module loads, on
// the client, on the server, in a server function and in an installed package, whichever of the two is the older one; and
// a failure an action lets out that nothing takes is said once, in development and in production. The other runtimes are
// made from this one: one of another number, and one from before the number (no `abi`, the prelude under its old name, no
// `keep`), which is what a page with an old `@reactivescript/runtime` in its node_modules has.
// Needs the crate's release build, runtime/dist, packages/edits/dist, ref/node_modules and Playwright's Chromium.
// Usage: node compiler/test/runtime-abi.mjs
import { createRequire } from "node:module";
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import path from "node:path";
import { repo, install, compile, bundle } from "./edits-kit.mjs";

let pass = 0, fail = 0;
const check = (name, ok, got) => { ok ? pass++ : fail++; console.log(`${ok ? "  ✓" : "  ✗"} ${name}${ok ? "" : `\n      ${JSON.stringify(got)?.slice(0, 1200)}`}`); };
const same = (name, got, want) => check(name, JSON.stringify(got) === JSON.stringify(want), { got, want });

// ---- one number, and one text, in both compilers
const abi = Number(/export const ABI = (\d+);/.exec(readFileSync(path.join(repo, "ref/compile/abi.ts"), "utf8"))[1]);
same("the crate's number is the runtime's", Number(/RUNTIME_ABI: u32 = (\d+);/.exec(readFileSync(path.join(repo, "compiler/src/packages.rs"), "utf8"))[1]), abi);

const ws = install("runtime-abi");
for (const f of readdirSync(path.join(ws, "src"))) rmSync(path.join(ws, "src", f), { recursive: true });
writeFileSync(path.join(ws, "src/api.js"), `export const calls = [];
export const send = k => new Promise((ok, no) => { calls.push({ k, ok, no }); globalThis.calls = calls; });
export const broken = () => { throw new Error("broken helper"); };
export const run = async f => { try { await f(); globalThis.host = "fine"; } catch (e) { globalThis.host = "the host had " + e.message; } };
`);
writeFileSync(path.join(ws, "src/api.d.rx"), `export fn send(k: string): Promise<string>
export fn broken(): string
export fn run(f: () => Promise<void>): void
`);
writeFileSync(path.join(ws, "src/child.rx"), `export component Child(props: { n: number }) { <b>{props.n}</b> }
`);
writeFileSync(path.join(ws, "src/main.rx"), `import { send, broken, run } from "./api.js"
import { Child } from "./child.rx"
export default component App() {
  source out := ""
  source n := 0
  action keeps(row: { id: string }) { try { let r = await send(row.id); out := r + row.id } catch {} }
  action panics() { out := broken() }
  action late() { try { await send("late") } catch {}
    out := broken() }
  action awaited() { try { await late(); out := "unreachable" } catch (e) { onFlush(() => { out := "caught: " + e.message }) } }
  action passesOn() { await late() }
  action handled() { try { await send("handled") } catch (e) { onFlush(() => { out := "handled: " + e.message }) } }
  <div>
    <p class="out">{out}</p><Child n={n} />
    <button class="keeps" onClick={() => { keeps({ id: "k" }) }}>keeps</button>
    <button class="panics" onClick={() => { n := v => v + 1; panics() }}>panics</button>
    <button class="late" onClick={() => { late() }}>late</button>
    <button class="awaited" onClick={() => { awaited() }}>awaited</button>
    <button class="passes" onClick={() => { passesOn() }}>passes on</button>
    <button class="handled" onClick={() => { handled() }}>handled</button>
    <button class="inline" onClick={() => { action { try { await send("inline") } catch {}
      out := broken() } }}>inline</button>
    <button class="host" onClick={() => { run(late) }}>host</button>
    <button class="plain" onClick={() => { n := v => v + 1 }}>plain</button>
  </div>
}
`);
writeFileSync(path.join(ws, "src/list.rx"), `import { createEdits } from "@reactivescript/edits"
import { send } from "./api.js"
export default component List() {
  rows = createEdits({ key: () => "all", read: k => [{ id: k }], save: send, apply: (rs, c) => [...rs, { id: c }] })
  <p class="out">list</p>
}
`);
writeFileSync(path.join(ws, "src/rpc.rx"), `server fn double(n: number) { return n * 2 }
export default component Rpc() { source a := 0
  action ask() { try { let r = await double(2); a := r } catch {} }
  <button onClick={() => { ask() }}>{a}</button> }
`);

// ---- the runtimes: this one, one of another number, and one from before the number
const real = path.join(ws, "node_modules/@reactivescript/runtime");
const other = {
  newer: s => s.replace(/\bABI = \d+;/, `ABI = ${abi + 1};`),
  older: s => s.replace(/\bABI = \d+;/, "ABI = void 0;").replace(/\n\s*refuseOlder\(app\);/g, "").replace(/\n(\s*)b: \{\n/, "\n$1B: {\n").replace(/\bkeep\b(?=[,:(])/g, "keep$gone"),
};
const runtimes = { real };
for (const [name, edit] of Object.entries(other)) {
  const to = path.join(ws, "runtimes", name, "node_modules/@reactivescript/runtime"); cpSync(real, to, { recursive: true, dereference: true });
  for (const f of ["web.js", "server.js"]) { const p = path.join(to, "dist", f), was = readFileSync(p, "utf8"), now = edit(was); if (now === was) throw new Error(`${name}: ${f} was not changed`); writeFileSync(p, now); }
  runtimes[name] = to;
}
check("the runtime from before the number has none, and no `keep`", !/\babi: \d|refuseOlder\(app\)|\bkeep[,:]/.test(readFileSync(path.join(runtimes.older, "dist/web.js"), "utf8")));

const { chromium } = createRequire(import.meta.url)("playwright");
const browser = await chromium.launch();
async function open(dir, runtime, prod, main = "main.rx") {
  const page = await browser.newPage(), errors = [], said = [];
  page.on("pageerror", e => errors.push(String(e.message))); page.on("console", m => { if (m.type() === "error") said.push(m.text()); });
  const js = bundle(ws, `import main from ${JSON.stringify(`${dir}/dom/${main}.js`)}; import { createApp } from ${JSON.stringify(path.join(runtimes[runtime], "dist/web.js"))};
const app = globalThis.app = createApp({ root: document.getElementById("app") }); app.mount(main(app));`, prod ? ["browser"] : undefined);
  await page.setContent('<div id="app"></div>'); await page.addScriptTag({ content: js });
  const settle = () => page.evaluate(async () => { for (let i = 0; i < 4; i++) await new Promise(r => setTimeout(r, 0)); });
  await settle();
  return { page, errors, said, settle, click: async s => { await page.click(s); await settle(); }, text: () => page.evaluate(() => document.querySelector(".out")?.textContent ?? null),
    answer: async (v, bad) => { await page.evaluate(([v, bad]) => { const c = calls.shift(); bad ? c.no(new Error(v)) : c.ok(v); }, [v, bad]); await settle(); } };
}
const program = compile(ws, "src/main.rx");
// what the last release compiled: no check, and the prelude by its old name
const old = path.join(ws, "old"); cpSync(program, old, { recursive: true });
const unchecked = f => { const was = readFileSync(f, "utf8"), now = was.replace(/\n\s*if \(__rt\.abi !== \d+\) throw Error\([^\n]*\);?/g, "").replace(/__rt\.b;/g, "__rt.B;"); if (now === was || /__rt\.abi/.test(now)) throw new Error(`no check found in ${f}`); writeFileSync(f, now); };
for (const t of ["dom", "ssr"]) for (const f of ["main.rx.js", "child.rx.js"]) unchecked(path.join(old, t, f));

const installs = /Install one version of @reactivescript\/compiler and @reactivescript\/runtime, then rebuild; a package's own dist is rebuilt by its author \(rxc build --lib\) or updated\./;
console.log("a module on another runtime, in a page");
for (const prod of [false, true]) {
  const mode = prod ? "production" : "development";
  { const t = await open(program, "real", prod); await t.click(".keeps"); await t.answer("r"); same(`${mode}: the runtime it was compiled for`, [await t.text(), t.errors, t.said], ["rk", [], []]); await t.page.close(); }
  { const t = await open(program, "newer", prod); check(`${mode}: a newer runtime`, t.errors.length === 1 && t.errors[0].includes(`main.rx was compiled for runtime ABI ${abi}, and the @reactivescript/runtime it loaded has ${abi + 1}.`) && installs.test(t.errors[0]), t.errors); await t.page.close(); }
  { const t = await open(program, "older", prod); check(`${mode}: a runtime from before the number, where a click would have done nothing`, t.errors.length === 1 && t.errors[0].includes(`it loaded has none: it is older.`) && installs.test(t.errors[0]), t.errors); await t.page.close(); }
  { const t = await open(old, "real", prod); check(`${mode}: a module compiled before the number`, t.errors.length === 1 && t.errors[0].includes(`a module compiled by an older @reactivescript/compiler was loaded by a runtime with ABI ${abi}`) && /Rebuild it with the installed compiler/.test(t.errors[0]), t.errors); await t.page.close(); }
  { const t = await open(old, "older", prod); await t.click(".plain"); same(`${mode}: an old module on its own old runtime is as it was`, [await t.page.evaluate(() => document.querySelector("b").textContent), t.errors], ["1", []]); await t.page.close(); }
}

console.log("an installed package");
{
  const list = compile(ws, "src/list.rx"), dist = path.join(ws, "node_modules/@reactivescript/edits/dist");
  { const t = await open(list, "real", false, "list.rx"); same("the package as it was built", [await t.text(), t.errors], ["list", []]); await t.page.close(); }
  const keep = path.join(ws, "edits-dist"); cpSync(dist, keep, { recursive: true, dereference: true });
  unchecked(path.join(dist, "browser/index.js"));
  { const t = await open(list, "real", false, "list.rx"); check("its dist built before the number, in an app built now", t.errors.length === 1 && /a module compiled by an older @reactivescript\/compiler was loaded/.test(t.errors[0]) && /a package's own dist is rebuilt by its author/.test(t.errors[0]), t.errors); await t.page.close(); }
  rmSync(dist, { recursive: true }); cpSync(keep, dist, { recursive: true });
  const f = path.join(dist, "browser/index.js"); writeFileSync(f, readFileSync(f, "utf8").replaceAll(`abi !== ${abi}`, `abi !== ${abi + 1}`).replace(`for runtime ABI ${abi}`, `for runtime ABI ${abi + 1}`));
  { const t = await open(list, "real", false, "list.rx"); check("its dist built for a newer runtime, by the package's own module", t.errors.length === 1 && t.errors[0].includes(`index.rx was compiled for runtime ABI ${abi + 1}, and the @reactivescript/runtime it loaded has ${abi}.`), t.errors); await t.page.close(); }
}

console.log("on the server");
{
  const load = async (rt, dir) => { // each runtime in a process of its own: its Solid is one per process
    const file = path.join(ws, `serve-${rt}-${path.basename(dir)}.mjs`);
    writeFileSync(file, `import { createApp } from ${JSON.stringify(pathToFileURL(path.join(runtimes[rt], "dist/server.js")).href)}; import main from ${JSON.stringify(pathToFileURL(path.join(dir, "ssr/main.rx.js")).href)};
let html = ""; try { const app = createApp({ request: new Request("http://localhost/") }); await new Promise(end => app.stream(main(app), { write: s => { html += s; }, end })); console.log(JSON.stringify({ html })); } catch (e) { console.log(JSON.stringify({ threw: e.message })); }`);
    return JSON.parse(execFileSync(process.execPath, [file], { cwd: ws, encoding: "utf8" }).trim().split("\n").at(-1));
  };
  check("the runtime it was compiled for", /class="?out/.test((await load("real", program)).html ?? ""), await load("real", program));
  check("a newer runtime", (await load("newer", program)).threw?.includes(`has ${abi + 1}.`));
  check("a runtime from before the number", (await load("older", program)).threw?.includes("has none: it is older."));
  check("a module compiled before the number", (await load("real", old)).threw?.includes("a module compiled by an older @reactivescript/compiler"));
  // a server function runs in its own request, with the app of that request and no module of the page around it
  const rpc = readFileSync(path.join(compile(ws, "src/rpc.rx"), "ssr/rpc.rx.js"), "utf8");
  const body = /"use server";?\s*const __rt = globalThis\.__rx_app \?\? s\$app\(\);\s*if \(__rt\.abi !== \d+\) throw Error\(/.test(rpc);
  check("a server function asks the app it runs in", body, rpc.slice(0, 900));
}

console.log("a failure an action lets out");
for (const prod of [false, true]) {
  const mode = prod ? "production" : "development", heard = /an action failed, and nothing caught it/;
  const t = await open(program, "real", prod);
  const told = async (name, click, then, want, text) => { t.said.length = 0; await t.click(click); if (then) await then(); same(`${mode}: ${name}`, [t.said.filter(s => heard.test(s) && /broken helper/.test(s)).length, t.said.length, await t.text(), t.errors], [want, want, text, []]); };
  const late = () => t.answer("ok");
  await told("thrown at once, by a handler's action", ".panics", null, 1, "");
  check(`${mode}: and it is the app's`, await t.page.evaluate(() => app.asyncError?.message) === "broken helper");
  await told("thrown after an `await`", ".late", late, 1, "");
  await told("thrown by an inline action", ".inline", late, 1, "");
  await told("one the awaiting action catches is not said", ".awaited", late, 0, "caught: broken helper");
  await told("one it passes on is said once", ".passes", late, 1, "caught: broken helper");
  await told("one a JavaScript caller awaits and catches is the caller's", ".host", late, 0, "caught: broken helper");
  same(`${mode}: and it had it`, await t.page.evaluate(() => globalThis.host), "the host had broken helper");
  await told("a rejection the action catches is not said", ".handled", () => t.answer("offline", true), 0, "handled: offline");
  await t.page.close();
}
await browser.close();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
