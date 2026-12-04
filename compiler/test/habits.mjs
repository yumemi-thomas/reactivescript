// 07, EF-5, R-f-6 (2026-12-02): habits of TypeScript and Solid whose refusal printed nothing to write (the study rx-remaining,
// B2-1–B2-4: `fn f({ x, y }: P)`, `onClick={async () => …}`, `while` with a write, `onCleanup(…)`), and the messages met on
// the way through them. Each is checked by both checkers as first written; where it is refused, what the message prints is
// pasted as printed and checked again, and the program that comes out is run in Chromium (Solid's development and
// production builds) and must do what the first one meant.   node compiler/test/habits.mjs   (needs what bench/run.mjs needs)
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ws, workspace, both, Runner } from "../../bench/harness.mjs";

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");
workspace();
const dir = path.join(ws, "habits"); rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
cpSync(path.join(repo, "std/package.json"), path.join(dir, "node_modules/@reactivescript/std/package.json"));
cpSync(path.join(repo, "std/src"), path.join(dir, "node_modules/@reactivescript/std/src"), { recursive: true });

let pass = 0, fail = 0;
const check = (name, ok, got) => { ok ? pass++ : fail++; console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n    ${String(typeof got === "string" ? got : JSON.stringify(got)).slice(0, 900)}`}`); return !!ok; };
let seq = 0;
const file = src => { const f = path.join(dir, `p${++seq}.rx`); writeFileSync(f, src); return f; };
const codes = r => r.diagnostics.map(d => d.code);
const show = r => `crate: ${codes(r.crate).join(",") || "accepted"} / ref: ${codes(r.ref).join(",") || "accepted"} — ${[...r.crate.diagnostics, ...r.ref.diagnostics].map(d => d.message).join(" | ").slice(0, 700)}`;
const msg = r => r.crate.diagnostics.map(d => d.message).join("\n");
/** Refused alike, with `code`, and a message that holds every one of `says`. */
const refused = (name, src, code, says = []) => { const r = both(file(src)); check(`refused (${code}) and says what to write: ${name}`, r.agree && codes(r.crate).includes(code) && codes(r.ref).includes(code) && says.every(s => msg(r).includes(s) && r.ref.diagnostics.map(d => d.message).join("\n").includes(s)), show(r)); return r; };
const accepted = (name, src) => { const f = file(src); const r = both(f); return check(`accepted: ${name}`, r.agree && !r.crate.diagnostics.length && !r.ref.diagnostics.length, show(r)) ? f : null; };
/** Clicks `.b` `clicks` times, in both builds: what `.o` shows after each. */
async function run(name, f, clicks, want) {
  if (!f) return;
  for (const production of [false, true]) {
    const h = new Runner(dir, path.basename(f), undefined, { production });
    const base = await h.serve(); const page = await h.open(base); const seen = [await h.text(page, ".o")];
    for (let k = 0; k < clicks; k++) { await page.click(".b"); await new Promise(res => setTimeout(res, 150)); seen.push(await h.text(page, ".o")); }
    check(`${name}, ${production ? "production" : "development"}: ${seen.join(" → ")}`, JSON.stringify(seen) === JSON.stringify(want) && !h.problems.length, { seen, problems: h.problems });
    await h.close();
  }
}

// B2-1: a fn's parameter destructured is read as a component's props are (RG-4b): each name an equation of the body
{
  const f = accepted("fn len({ x, y }: P) (rx-remaining h01)", 'type P = { x: number; y: number }\nfn len({ x, y }: P): number => Math.sqrt(x * x + y * y)\nexport default component App() {\n  source p: P := { x: 3, y: 4 }\n  <button class="b" onClick={() => { p := { x: 6, y: 8 } }}><span class="o">{len(p)}</span></button>\n}\n');
  await run("…and computes from the record it is given", f, 1, ["5", "10"]);
  accepted("…a default, a rename, an array pattern, and a block body", 'type P = { a: number; b?: number }\nfn f({ a: first, b = 2 }: P, [k, j]: number[]): number {\n  s = first + b\n  s * k + j\n}\nexport default component App() {\n  <p>{f({ a: 1 }, [10, 1])}</p>\n}\n');
  const g = accepted("…exported, and called from another module's handler", 'type P = { x: number; y: number }\nexport fn sum({ x, y }: P): number => x + y\nexport default component App() {\n  source n := 0\n  <button class="b" onClick={() => { n := sum({ x: n, y: 2 }) }}><span class="o">{n}</span></button>\n}\n');
  await run("…and a handler's call of it", g, 2, ["0", "2", "4"]);
  refused("…a `ref` parameter is a name (an accessor is not destructured)", "fn f(ref { a }: { a: number }): number => a\nexport default component App() {\n  <p>{f({ a: 1 })}</p>\n}\n", "PARSE");
}

// B2-2: `async` before an arrow
{
  const r = refused("onClick={async () => …} (h12)", 'export default component App() {\n  source r := ""\n  <button onClick={async () => { r := "x" }}>{r}</button>\n}\n', "PARSE", ["`async` is not written in .rx", "`() => { … }`"]);
  void r;
  refused("…with a parameter, `async (e) =>`", 'export default component App() {\n  source r := ""\n  <input onInput={async (e) => { r := e.target.value }} />\n}\n', "PARSE", ["`async` is not written in .rx"]);
  refused("…and `async e =>`", 'export default component App() {\n  source r := ""\n  <input onInput={async e => { r := e.target.value }} />\n}\n', "PARSE", ["`async` is not written in .rx"]);
  // the message's way, and the next ones on it (std's fetch, a statement's await, the handler's failure), pasted in turn
  const first = 'export default component App() {\n  source r := ""\n  <button class="b" onClick={() => { const x = await fetch("data:text/plain,hi"); r := await x.text() }}><span class="o">{r}</span></button>\n}\n';
  const r1 = both(file(first));
  const imp = /`(import \{ fetch \} from "@reactivescript\/std\/platform")`/.exec(msg(r1))?.[1];
  check("…written without the word: `fetch` prints std's import, the `await` inside an expression its statement", r1.agree && !!imp && /let v = await x\.text\(…\)/.test(msg(r1)), show(r1));
  const second = `${imp}\n` + first.replace("r := await x.text()", "let v = await x.text(); r := v");
  const r2 = both(file(second));
  check("…pasted: what is left is the handler's failure, and its message prints the `try` (no caller's)", r2.agree && JSON.stringify(codes(r2.crate)) === '["UNCAUGHT_ACTION_FAILURE"]' && /this handler is an action/.test(msg(r2)) && /`try \{ … \} catch \(e\) \{ error := e\.message \}`/.test(msg(r2)) && !/inferred here \(AC-1b/.test(msg(r2)), show(r2));
  const f = accepted("…the steps in that `try`", second.replace("{ const x = await fetch(\"data:text/plain,hi\"); let v = await x.text(); r := v }", "{ try { const x = await fetch(\"data:text/plain,hi\"); let v = await x.text(); r := v } catch (e) { r := e.message } }"));
  await run("…and runs", f, 1, ["", "hi"]);
}

// B2-3: `while` with a write
{
  const src = 'export default component App() {\n  source n := 0\n  <button class="b" onClick={() => { while (n < 3) { n := n + 1 } }}><span class="o">{n}</span></button>\n}\n';
  refused("while (n < 3) { n := n + 1 } in a handler (h02)", src, "PARSE", ["`while` is not .rx", "`fn step(n: number): number => n < 3 ? step(n + 1) : n`", "`n := step(n)`"]);
  const f = accepted("…the printed fn and write, pasted", 'fn step(n: number): number => n < 3 ? step(n + 1) : n\n' + src.replace("{ while (n < 3) { n := n + 1 } }", "{ n := step(n) }"));
  await run("…and ends where the loop would have", f, 1, ["0", "3"]);
  refused("…its own condition and step are printed (k > 1, k := k - 2)", 'export default component App() {\n  source k := 9\n  <button onClick={() => { while (k > 1) { k := k - 2 } }}>{k}</button>\n}\n', "PARSE", ["`fn step(k: number): number => k > 1 ? step(k - 2) : k`", "`k := step(k)`"]);
  refused("…a loop on a line of its own", 'export default component App() {\n  source n := 0\n  <button onClick={() => {\n    while (n < 3) { n := n + 1 }\n  }}>{n}</button>\n}\n', "PARSE", ["`fn step(n: number): number => n < 3 ? step(n + 1) : n`"]);
  refused("…a loop that reads another name gets the form, not a false fn", 'export default component App() {\n  source n := 0\n  source m := 3\n  <button onClick={() => { while (n < m) { n := n + 1 } }}>{n}</button>\n}\n', "PARSE", ["`while` is not .rx", "a fn that calls itself"]);
}

// B2-4: `onCleanup(…)` in an effect
{
  const src = 'export default component App() {\n  source n := 0\n  source ticks := 0\n  effect (n) { let t = setInterval(() => { ticks := v => v + 1 }, 20); onCleanup(() => clearInterval(t)) }\n  <button class="b" onClick={() => { n := n + 1 }}><span class="o">{n}</span></button>\n}\n';
  refused("onCleanup(…) in an effect's apply block (h07)", src, "UNBOUND", ["write `return () => clearInterval(t)` as the block's last statement"]);
  const f = accepted("…the printed `return`, pasted", src.replace("onCleanup(() => clearInterval(t))", "return () => clearInterval(t)"));
  await run("…and runs", f, 2, ["0", "1", "2"]);
  refused("…a function given by its name", 'export default component App() {\n  source n := 0\n  effect (n) { let stop = () => {}; onCleanup(stop) }\n  <p>{n}</p>\n}\n', "UNBOUND", ["write `return stop`"]);
  accepted("…a program that declares its own onCleanup is its own", 'fn onCleanup(x: number): number => x + 1\nexport default component App() {\n  source n := 0\n  source m := 0\n  effect (n) { m := onCleanup($0) }\n  <p>{m}</p>\n}\n');
}

// what else the study's habits printed that was no way through (h08): `throw new Error(…)` printed a `.js` factory beside the error class
{
  const src = 'export default component App() {\n  source msg := ""\n  action go(s: string) { try { if (s == "") { throw new Error("empty") }; msg := s } catch (e) { msg := "bad" } }\n  <button class="b" onClick={() => go("")}><span class="o">{msg}</span></button>\n}\n';
  const r = refused("throw new Error(…) (h08): the error class to declare, once", src, "UNBOUND", ["`error Failed(message: string) => message`"]);
  check("…and no `.js` factory for `new Error`", !/made\.js/.test(msg(r)) && codes(r.crate).length === 1, show(r));
  const f = accepted("…the printed class, pasted", 'error Failed(message: string) => message\n' + src.replace('throw new Error("empty")', 'throw Failed("empty")'));
  await run("…and runs", f, 1, ["", "bad"]);
}

// (h15) a property of the page's own object, written with `=`: the message led with `document.title := …`, which is refused
{
  const src = 'export default component App() {\n  source n := 0\n  effect (n) { document.title = "n " + $0 }\n  <button class="b" onClick={() => { n := n + 1 }}><span class="o">{n}</span></button>\n}\n';
  const r = refused("document.title = … in an effect (h15): the setter to write, with its own value", src, "ASSIGNMENT", ["`export const setTitle = (v) => { document.title = v }`", "`import { setTitle } from \"./page.js\"`", '`setTitle("n " + $0)`']);
  check("…and no `document.title := …`", !/document\.title :=/.test(msg(r)), show(r));
  writeFileSync(path.join(dir, "page.js"), "export const setTitle = (v) => { document.title = v }\n");
  const f = accepted("…the printed helper, pasted", 'import { setTitle } from "./page.js"\n' + src.replace('document.title = "n " + $0', 'setTitle("n " + $0)'));
  if (f) for (const production of [false, true]) {
    const h = new Runner(dir, path.basename(f), undefined, { production }); const page = await h.open(await h.serve());
    await page.click(".b"); await new Promise(res => setTimeout(res, 150));
    check(`…and sets the title, ${production ? "production" : "development"}`, (await page.title()) === "n 1" && !h.problems.length, { title: await page.title(), problems: h.problems });
    await h.close();
  }
  // re-check 15's c06 (2026-12-02): the helper as printed failed rx-tsc (TS7016, no declaration for ./page.js) — the message
  // prints its \`.d.ts\` line too; and a template value was cut at its first \`}\` (\`setTitle(\`${laps.length)\`)
  const tpl = src.replace('document.title = "n " + $0', "document.title = `${$0} laps`");
  writeFileSync(path.join(dir, "h15t.rx"), tpl);
  const r2 = both(path.join(dir, "h15t.rx")), m2 = r2.crate.diagnostics[0]?.message ?? "";
  check("…a template value printed whole, and the `.d.ts` line, both checkers alike", r2.agree && (r2.ref.diagnostics[0]?.message ?? "").endsWith(m2.slice(m2.indexOf(" — "))) && m2.includes("`setTitle(`${$0} laps`)`") && m2.includes("`export declare const setTitle: (v: string) => void` in ./page.d.ts"), show(r2));
  const td = path.join(dir, "h15-tsc"); rmSync(td, { recursive: true, force: true }); mkdirSync(td, { recursive: true });
  const dts = /`(export declare const setTitle: [^`]*)`/.exec(m2)?.[1];
  writeFileSync(path.join(td, "page.js"), "export const setTitle = (v) => { document.title = v }\n"); writeFileSync(path.join(td, "page.d.ts"), `${dts}\n`);
  writeFileSync(path.join(td, "main.rx"), 'import { setTitle } from "./page.js"\n' + tpl.replace("document.title = `${$0} laps`", "setTitle(`${$0} laps`)"));
  writeFileSync(path.join(td, "tsconfig.json"), (await import("./pasted-cases.mjs")).TSCONFIG_TEXT);
  const t = spawnSync(process.execPath, [path.join(repo, "tooling/rx-language-server/bin/tsc.js"), "-p", "."], { cwd: td, encoding: "utf8", timeout: 300000 });
  check("…the helper, its `.d.ts` line and the call pasted: rx-tsc clean (the README's tsconfig)", t.status === 0 && !/error/.test(`${t.stdout}${t.stderr}`), `${t.stdout}${t.stderr}`.slice(0, 600));
}

// (from round D2) a class made inline where its instance is not bound, `client={new QueryClient()}`: the message offered only
// `pure`, false of a client that keeps a cache — it leads with `instantiates` and the binding now
{
  writeFileSync(path.join(dir, "kit.js"), "export class QueryClient { constructor() { this.cache = new Map() } }\nexport const Provider = (p) => p.children\n");
  writeFileSync(path.join(dir, "kit.d.rx"), "export class QueryClient(config?: any): { cache: any }\nexport component Provider(props: { client: any; children: any })\n");
  const src = 'import { QueryClient, Provider } from "./kit.js"\nexport default component App() {\n  <Provider client={new QueryClient()}><p class="o">x</p></Provider>\n}\n';
  const r = refused("a class made inline in a prop, its row saying nothing: `instantiates` and the binding, first", src, "IO_IN_REACTIVE", ["`instantiates` at the end of its row, `export class QueryClient(…) … instantiates`", "`queryClient = new QueryClient(…)`"]);
  check("…and `pure` only for a value computed from its arguments", /where it only computes a value from its arguments \(a date, a URL\)/.test(msg(r)), show(r));
  writeFileSync(path.join(dir, "kit.d.rx"), "export class QueryClient(config?: any): { cache: any } instantiates\nexport component Provider(props: { client: any; children: any })\n");
  const f = accepted("…the row and the binding, pasted", src.replace("  <Provider client={new QueryClient()}>", "  queryClient = new QueryClient()\n  <Provider client={queryClient}>"));
  await run("…and runs", f, 0, ["x"]);
}

// (from round D2's e02) `import pure` over a row a draft read `instantiates` from the code (a hook): a false word, refused
{
  const nm = path.join(dir, "node_modules"); mkdirSync(path.join(nm, "hooky"), { recursive: true }); mkdirSync(path.join(nm, ".rx-types"), { recursive: true });
  writeFileSync(path.join(nm, "hooky/package.json"), JSON.stringify({ name: "hooky", version: "1.0.0", type: "module", main: "index.js" }));
  writeFileSync(path.join(nm, "hooky/index.js"), 'import { createSignal } from "solid-js"\nexport const useLabel = () => { const [s] = createSignal("hi"); return s }\n');
  writeFileSync(path.join(nm, ".rx-types/hooky.d.rx"), "//@ generated hooky@1.0.0 (MO-8l, draft 27, types 0): drafted from hooky's TypeScript types\nexport fn useLabel(): ref string instantiates\n");
  const src = 'import pure { useLabel } from "hooky"\nexport default component App() {\n  label = useLabel()\n  <p class="o">{label}</p>\n}\n';
  refused("`import pure` over a draft's `instantiates` row (a hook)", src, "IMPORT_ROW_MISMATCH", ['`import { useLabel } from "hooky"`']);
  const f = accepted("…the import without the word, pasted", src.replace("import pure {", "import {"));
  await run("…and runs", f, 0, ["hi"]);
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
