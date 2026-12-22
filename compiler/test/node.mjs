// The Node-API build loads on this platform and compiles a program for every target: what CI checks on each binary
// before it is published. Usage: node test/node.mjs (after `npm run build`)
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";

const { app } = createRequire(import.meta.url)("../index.js");
const examples = fileURLToPath(new URL("../../examples/", import.meta.url));
let fail = 0;
// the last: a client-only build (08 CN-3d), as the Vite front end asks for one
for (const [entry, target, spa] of [["todo.rx", "dom"], ["todo.rx", "ssr"], ["shop/main.rx", "universal"], ["shop/main.rx", "dom", true]]) {
  const out = JSON.parse(app(path.join(examples, entry), target, null, spa));
  const modules = Object.keys(out.modules ?? {});
  const ok = modules.length > 0 && !out.error && !out.diagnostics;
  if (!ok) fail++;
  console.log(`${ok ? "✓" : "✗"} ${entry} (${target}${spa ? ", client-only" : ""}): ${ok ? `${modules.length} modules` : JSON.stringify(out).slice(0, 300)}`);
}
const bad = JSON.parse(app(path.join(examples, "missing.rx")));
if (!bad.error) { fail++; console.log("✗ a missing entry is not an error"); } else console.log("✓ a missing entry is an error");
// a relative JS import is the app's own file (MO-8): it stays an ES import, no package.json `#imports` needed; `./api`
// stays the injected API (CP-4)
const dir = mkdtempSync(path.join(tmpdir(), "rx-import-"));
writeFileSync(path.join(dir, "util.js"), "export const greet = n => `hi ${n}`;\n");
writeFileSync(path.join(dir, "main.rx"), [
  'import pure { greet } from "./util.js"',
  'import { save } from "./api"',
  'export default component App() {',
  '  source n := 1',
  '  <p onClick={() => { save(n) }}>{greet(n)}</p>',
  '}',
].join("\n"));
const rel = JSON.parse(app(path.join(dir, "main.rx"), "dom", null, true));
const code = Object.values(rel.modules ?? {}).map(m => m.code).join("\n");
const relOk = !rel.error && !rel.diagnostics && /from "\.\/util\.js"/.test(code) && !/from "\.\/api"/.test(code);
if (!relOk) fail++;
console.log(`${relOk ? "✓" : "✗"} a relative JS import stays an ES import${relOk ? "" : `: ${JSON.stringify(rel).slice(0, 300)}`}`);
// MO-8: a JS import named like a built-in (`fetch`, `map`, `log`) binds the module's export, not the prelude's (#74);
// only `./prelude` is the language's
writeFileSync(path.join(dir, "lib.js"), "export const fetch = k => `lib.js got ${k}`; export const map = 1;\n");
writeFileSync(path.join(dir, "named.rx"), [
  'import { fetch, map as m } from "./lib.js"',
  'import pure { len } from "./prelude"',
  'export default component App() {',
  '  source out := "-"',
  '  <p onClick={() => { out := fetch("x") }}>{out}{len(out)}{m}</p>',
  '}',
].join("\n"));
const named = JSON.parse(app(path.join(dir, "named.rx"), "dom", null, true));
const namedCode = Object.values(named.modules ?? {}).map(m => m.code).join("\n");
const namedOk = !named.error && !named.diagnostics && /import \{ fetch as w\$fetch, map as w\$m \} from "\.\/lib\.js"/.test(namedCode) && /v\$fetch = w\$fetch/.test(namedCode) && /v\$len = __B\.len/.test(namedCode) && !/__B\.fetch/.test(namedCode);
if (!namedOk) fail++;
console.log(`${namedOk ? "✓" : "✗"} a JS import named like a built-in binds the import${namedOk ? "" : `: ${namedCode.slice(0, 600)}`}`);
// MO-8d: a name the .d.rx declares `export type` binds no value and is not imported (#78)
writeFileSync(path.join(dir, "kinds.d.rx"), 'export type Outcome = { kind: "idle" } | { kind: "sent" }\nexport fn post(body: object)\n');
writeFileSync(path.join(dir, "kinds.js"), "export function post(_b) {}\n");
writeFileSync(path.join(dir, "typed.rx"), [
  'import { Outcome, post } from "./kinds"',
  'export default component App() {',
  '  source o: Outcome := { kind: "idle" }',
  '  <p onClick={() => { post({}) }}>{o.kind}</p>',
  '}',
].join("\n"));
const typed = JSON.parse(app(path.join(dir, "typed.rx"), "dom", null, true));
const typedCode = Object.values(typed.modules ?? {}).map(m => m.code).join("\n");
const typedOk = !typed.error && !typed.diagnostics && /import \{ post as w\$post \} from "\.\/kinds"/.test(typedCode) && !/Outcome/.test(typedCode);
if (!typedOk) fail++;
console.log(`${typedOk ? "✓" : "✗"} a declared type import binds nothing${typedOk ? "" : `: ${JSON.stringify(typed).slice(0, 600)}`}`);
// MO-5: the bundler receives the barrel and its value dependencies, even when its types form a cycle.
mkdirSync(path.join(dir, "cart"));
writeFileSync(path.join(dir, "cart/index.rx"), 'export type { Item } from "./types"\nexport { count } from "./model"');
writeFileSync(path.join(dir, "cart/types.rx"), 'import { count } from "./index"\nexport type Item = { name: string }\neffect (count) { log(count) }');
writeFileSync(path.join(dir, "cart/model.rx"), 'export source count := 1');
writeFileSync(path.join(dir, "shop.rx"), 'import type { Item } from "./cart"\nimport { count } from "./cart"\nexport default component App() { <p>{count}</p> }');
const shop = JSON.parse(app(path.join(dir, "shop.rx"), "dom", null, true));
const runtimeFiles = Object.keys(shop.modules ?? {}).map(f => path.basename(f)).sort();
const shopOk = !shop.error && !shop.diagnostics && runtimeFiles.join(",") === "index.rx,model.rx,shop.rx";
if (!shopOk) fail++;
console.log(`${shopOk ? "✓" : "✗"} only cart runtime modules emitted (${runtimeFiles.join(", ")})`);
// W-6, MO-10i: a draft's updater evaluates its place once — the object, then the key — so a key with an effect is
// computed once, and the old value is read from the element the new one is written to; run here on a plain draft
writeFileSync(path.join(dir, "store.js"), "export const createStore = init => { const s = init; return [s, f => { f(s); }]; };\nlet i = 0;\nexport const next = () => i++;\n");
writeFileSync(path.join(dir, "store.d.rx"), "export pure fn createStore<T>(init: T): [T, (update: (draft state: T) => T | void) => void]\nexport fn next(): number\n");
writeFileSync(path.join(dir, "draft.rx"), [
  'import { createStore, next } from "./store.js"',
  'export default component App() {',
  '  [todos, setTodos] = createStore<{ items: number[] }>({ items: [10, 20, 30] })',
  '  <button onClick={() => { setTodos((d) => { d.items[next()] := v => v + 1 }) }}>bump</button>',
  '}',
].join("\n"));
const dr = JSON.parse(app(path.join(dir, "draft.rx"), "dom", null, true));
const dcode = Object.values(dr.modules ?? {}).map(m => m.code).join("\n");
const calls = (dcode.match(/next\(\)/g) ?? []).length;
const place = /const __o\$d = [^;]+\["items"\];\s*const __k\$d = [^;]*next\(\);\s*__o\$d\[__k\$d\] = \(/.test(dcode);
const dOk = !dr.error && !dr.diagnostics && calls === 1 && place;
if (!dOk) fail++;
console.log(`${dOk ? "✓" : "✗"} a draft updater's key is computed once (${calls} call${calls === 1 ? "" : "s"} of next)${dOk ? "" : `: ${(dr.error ?? JSON.stringify(dr.diagnostics) ?? dcode).slice(0, 900)}`}`);
// and the same statement, as JavaScript runs it: one element read and written
{
  const body = dcode.match(/\{\s*const __o\$d[\s\S]*?__o\$d\[__k\$d\]\);\s*\}/)?.[0];
  let calls2 = 0; const d = { items: [10, 20, 30] };
  const run = body && new Function("v$d", "next", body.replace(/\b[\w$]+\.next\(\)|\bv\$next\(\)|\bnext\(\)/g, "next()"));
  try { run?.(d, () => calls2++); } catch (e) { console.log(String(e)); }
  const ran = !!run && calls2 === 1 && JSON.stringify(d.items) === "[11,20,30]";
  if (!ran) fail++;
  console.log(`${ran ? "✓" : "✗"} ...run: one call, items ${JSON.stringify(d.items)}${ran ? "" : ` (${body ?? "no block"})`}`);
}
// Exercise emitted arrow bindings and control characters on both targets.
writeFileSync(path.join(dir, "formatter.rx"), String.raw`export fn formatter() =>
  (first: unknown, suffix?: string, ...items: number[]) =>
    typeof first === "string" ? first + "\n" + items.join("\t") + (suffix ?? "") : ""
export default component App() { <div>{formatter()("hello", "!", 1, 2)}</div> }`);
for (const target of ["dom", "ssr"]) {
  const out = JSON.parse(app(path.join(dir, "formatter.rx"), target));
  const code = Object.values(out.modules ?? {}).map(m => m.code).join("\n");
  const fn = code.match(/function v\$formatter\(\) \{[^}]+\}/)?.[0];
  const format = fn && new Function("__rt", "return (" + fn + ")()")({ eq: Object.is });
  const ok = format && format(42) === "" && format("a") === "a\n" && format("a", "!", 1, 2) === "a\n1\t2!";
  if (!ok) fail++;
  console.log(`${ok ? "✓" : "✗"} ${target} arrow parameters, typeof and control escapes`);
}
// Reusing a helper summary must still substitute each call's own arguments.
const selection = path.join(dir, "selection.rx");
for (const key of ["first", "second"]) {
  writeFileSync(selection, `fn pick(value: any) => value.nested.run
fn pair(a: any, b: any) => ({ first: pick(a), second: pick(b) })
fn pureRead() => 1
source count := 0
action change() { count := count + 1 }
export default component App() {
  handlers = pair({ nested: { run: pureRead } }, { nested: { run: change } })
  <div>{handlers.${key}()}</div>
}
`);
  const result = JSON.parse(app(selection));
  const ok = key === "first" ? !!result.modules :
    result.diagnostics?.length === 1 && result.diagnostics[0].code === "ACTION_CALLED_IN_OWNED_SCOPE";
  if (!ok) fail++;
  console.log(`${ok ? "✓" : "✗"} repeated helper retains the ${key} callback's effect`);
}
// CP-4c: only a hoisted await uses reg in an app. The runtime consumes it without retaining the binding
// for `refresh`; an element's ref is read once, untracked (07 §4, #79)
writeFileSync(path.join(dir, "attach.js"), "export const attach = el => { el.textContent = 'x' };\n");
writeFileSync(path.join(dir, "built.rx"), [
  'import pure { attach } from "./attach.js"',
  'component Row({ label }: { label: string }) {',
  '  upper = label + "!"',
  '  <li ref={attach}>{upper}</li>',
  '}',
  'export default component App() {',
  '  source items := ["a", "b"]',
  '  q = str(await fetch(items[0])) + "?"',
  '  o = { f: attach }',
  '  <ul>{for item in items { <Row label={item} /> }}</ul>',
  '  errored fallback(e) { <p>x</p> } {',
  '    {loading fallback { <p>l</p> } { <p ref={o.f}>{q}</p> }}',
  '  }',
  '  <button onClick={() => { refresh q }}>r</button>',
  '}',
].join("\n"));
const built = JSON.parse(app(path.join(dir, "built.rx"), "dom", null, true));
const builtCode = Object.values(built.modules ?? {}).map(m => m.code).join("\n");
const builtOk = !built.error && !built.diagnostics && (builtCode.match(/__rt\.reg\(/g) ?? []).length === 1 && /__rt\.reg\("q",/.test(builtCode) && /__rt\.hoisted\("q", a\$q\$0\)/.test(builtCode) && /__rt\.untrack\(\(\) => __rt\.snapshot\(v\$o\)\?\.f\)/.test(builtCode);
if (!builtOk) fail++;
console.log(`${builtOk ? "✓" : "✗"} an app only links the hoisted flight and reads the ref once${builtOk ? "" : `: ${(builtCode || JSON.stringify(built)).slice(0, 900)}`}`);
process.exit(fail ? 1 : 0);
