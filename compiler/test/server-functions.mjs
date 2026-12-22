// 12 SF-7c: a server function answers a request that no page render started. Its app is made for that request (SV-4), the
// runtime comes with it (no global of the host's), and it is another request's neither before nor after a page has been
// rendered in the process. SF-6c: what an undeclared failure was is said on the server and not to the caller.
// The module is compiled by the crate, split by Solid's `transformDirectives`, and called over Solid's own wire: its client
// half fetches, its handler answers.
// Needs `npm run build` in compiler/ and runtime/, and ref/node_modules.   node compiler/test/server-functions.mjs
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url)), repo = path.resolve(here, "../..");
const { app } = createRequire(import.meta.url)("../index.js");
const ws = path.join(here, ".out/server-functions"); rmSync(ws, { recursive: true, force: true });
mkdirSync(path.join(ws, "node_modules/@reactivescript"), { recursive: true });
for (const d of readdirSync(path.join(repo, "ref/node_modules")).filter(f => !f.startsWith("."))) symlinkSync(path.join(repo, "ref/node_modules", d), path.join(ws, "node_modules", d), "dir");
symlinkSync(path.join(repo, "runtime"), path.join(ws, "node_modules/@reactivescript/runtime"), "dir");
const file = (name, text) => { const p = path.join(ws, name); writeFileSync(p, text); return p; };
file("package.json", JSON.stringify({ type: "module" }));
file("db.d.rx", `export server pure fn read(id: number): Promise<{ id: number; title: string } | null>
export server fn write(id: number, title: string): Promise<void> updates(read)
export server pure fn broken(): Promise<string>
export error Taken(by: string)
export server fn claim(id: number): Promise<void> rejects(Taken)
`);
file("db.js", `import { getRequestEvent } from "@solidjs/web";
export const apps = [];
const rows = new Map([[1, { id: 1, title: "one" }]]);
const seen = () => apps.push(getRequestEvent()?.locals[Symbol.for("reactivescript.app")] ?? getRequestEvent()?.locals[Symbol.for("reactivescript.request-app")]);
export async function read(id) { seen(); return rows.get(id) ?? null; }
export async function write(id, title) { seen(); rows.set(id, { id, title }); }
export class Taken extends Error { constructor(by) { super("taken by " + by); this.by = by; this.password = "7731"; } }
export async function claim(id) { throw new Taken("ana"); }
export async function broken() { throw new Error("password 7731"); }
`);
const main = file("main.rx", `import server { read, write, broken, claim, Taken } from "./db.js"
export error Missing(id: number) => \`no row \${id}\`
fn shout(text: string) => text.toUpperCase()
server fn one(id: number) {
  let row = await read(id)
  if (row == null) { throw Missing(id) }
  return { ...row, title: shout(row.title) }
}
server fn rename(id: number, title: string) { await write(id, title) }
server fn both(id: number) { let a = await one(id); let b = await one(id); return [a.title, b.title] }
server fn take(id: number) { await claim(id) }
server fn fails() { return await broken() }
export default component App() {
  row = await one(1)
  source who := ""
  action go() { try { await take(1) } catch (e) { who := e.message } }
  action typed() { try { try { await take(1) } catch (e: Taken) { who := e.by } } catch (e) { who := e.message } }
  <button onClick={go}>{who}</button><button onClick={typed} />
  {errored fallback(e) { <p>failed</p> } { {loading fallback { <p>wait</p> } { <p>{row.title}</p> }} }}
}
`);
let pass = 0, fail = 0;
const check = (name, ok, got) => { if (ok) pass++; else fail++; console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n  ${JSON.stringify(got)?.slice(0, 700)}`}`); };

const out = JSON.parse(app(main, "ssr"));
if (out.diagnostics || out.error) { console.log(JSON.stringify(out)); process.exit(1); }
const code = Object.values(out.modules)[0].code;
const load = createRequire(path.join(ws, "package.json"));
const { transformDirectives } = load("@solidjs/compiler");
const split = mode => { const r = transformDirectives(code, { filename: "/main.mjs", root: "/", mode }); return r.valid ? r.code : code; };
const names = ["one", "rename", "both", "fails", "take"];
// the client half, in this process: its own copy of Solid's client, and a fetch that is the server's handler
const inClient = split("client").replaceAll("@solidjs/web/server-functions", pathToFileURL(path.join(ws, "node_modules/@solidjs/web/server-functions/dist/client.js")).href);
check("the client half holds no body and no runtime", !/serverApp|serverCall/.test(inClient), inClient.slice(0, 600));
check("and does not import the database (SF-5d)", !/db\.js["']/.test(inClient), inClient.match(/.*db\.js["'].*/g));
file("client.mjs", `${inClient}\nexport { ${names.map(n => `sf$${n} as ${n}`).join(", ")} };\n`);
file("server.mjs", split("server"));
const { default: page } = await import(pathToFileURL(path.join(ws, "server.mjs")).href);
const { handleServerFunctionRequest, configureServerFunctionsServer } = await import(pathToFileURL(path.join(ws, "node_modules/@solidjs/web/server-functions/dist/server.js")).href);
const { provideRequestEvent } = await import(pathToFileURL(load.resolve("@solidjs/web/storage")).href);
configureServerFunctionsServer({ provideEvent: provideRequestEvent });   // as Solid's Vite plugin does
const { apps } = await import(pathToFileURL(path.join(ws, "db.js")).href);
globalThis.fetch = (url, init) => { const headers = new Headers(init?.headers); headers.set("origin", "http://x"); headers.set("sec-fetch-site", "same-origin"); return handleServerFunctionRequest(new Request(new URL(url, "http://x/"), { ...init, headers })); };
const { one, rename, both, fails, take } = await import(pathToFileURL(path.join(ws, "client.mjs")).href);
const said = []; const log = console.error; console.error = (...a) => { said.push(a.map(x => x instanceof Error ? x.message : String(x)).join(" ")); };
const asks = async f => { try { return { is: await f() }; } catch (e) { return { failed: e.message }; } };

let r = await asks(() => one(1));
check("a request answers with no page rendered", r.is?.title === "ONE", r);
r = await asks(() => rename(1, "uno"));
check("a server function that answers nothing", "is" in r && r.is === undefined, r);
r = await asks(() => both(1));
check("one that calls another", JSON.stringify(r.is) === '["UNO","UNO"]', r);
r = await asks(() => one(7));
check("a declared failure reaches the caller", r.failed === "no row 7", r);
check("and is not said on the server", said.length === 0, said);
let taken; try { await take(1); } catch (e) { taken = e; }
check("an error class of the server's module crosses with its fields, and nothing else", taken?.message === "taken by ana" && taken.by === "ana" && !("password" in taken) && /#Taken$/.test(taken.$class), { ...taken });
r = await asks(() => fails());
check("an undeclared one does not", !!r.failed && !/7731/.test(r.failed), r);
check("and is said on the server, with the function's name", said.length === 1 && /server function fails/.test(said[0]) && /password 7731/.test(said[0]), said);
apps.length = 0; await both(1);
check("the functions of one request share its app", apps.length === 2 && apps[0] && apps[0] === apps[1], apps.map(a => typeof a));
apps.length = 0; await Promise.all([one(1), one(1), one(1)]);
check("each request has its own", apps.length === 3 && new Set(apps).size === 3 && apps.every(Boolean), apps.length);

const { createApp } = await import(pathToFileURL(path.join(ws, "node_modules/@reactivescript/runtime/dist/server.js")).href);
const shown = createApp({ request: new Request("http://x/") });
apps.length = 0;
const html = await new Promise((done, no) => { let s = ""; try { shown.stream(page(shown), { write: c => { s += c; }, end: () => done(s) }); } catch (e) { no(e); } });
check("a page's render runs the function in the page's app", html.includes("UNO") && apps.length === 1 && apps[0] === shown, [html, apps.length]);
apps.length = 0; await one(1);
check("a request that comes after it does not get the page's", apps.length === 1 && apps[0] && apps[0] !== shown, apps.length);
check("nothing is left on the process", globalThis.__rx_app === undefined, typeof globalThis.__rx_app);

// SF-3a: what a server function names of another `.rx` module, through a barrel too; SF-5d: a server's import that nothing
// uses yet
const many = (dir, files) => {
  const at = path.join(ws, dir); mkdirSync(at, { recursive: true });
  for (const f of ["db.d.rx", "db.js"]) writeFileSync(path.join(at, f), readFileSync(path.join(ws, f)));
  for (const [f, text] of Object.entries(files)) writeFileSync(path.join(at, f), text);
  const built = JSON.parse(app(path.join(at, "main.rx"), "ssr"));
  if (built.diagnostics || built.error) return { said: JSON.stringify(built.diagnostics ?? built.error) };
  const out = {};
  for (const [file, { code }] of Object.entries(built.modules)) {
    const name = path.basename(file, ".rx"), half = mode => { const r = transformDirectives(code, { filename: `/${dir}/${name}.mjs`, root: "/", mode }); return (r.valid ? r.code : code).replace(/(["']\.\/[a-z]+)\.rx(["'])/g, "$1.mjs$2"); };
    writeFileSync(path.join(at, `${name}.mjs`), half("server"));
    out[name] = half("client");
  }
  return { client: out, at };
};
const shell = 'export default component App() { <p>x</p> }\n';
const two = many("two", {
  "names.rx": 'export error NoRow(id: number) => `no row ${id}`\nfn wrap(s: string) => "[" + s + "]"\nexport fn label(s: string) => wrap(s.toUpperCase())\nexport source shown := 1\nexport fn isShown(id: number) => id == shown\n',
  "rows.rx": 'import server { read } from "./db.js"\nimport { NoRow } from "./names.rx"\nexport { NoRow, label as tag } from "./names.rx"\nexport server fn row(id: number) {\n  let r = await read(id)\n  if (r == null) { throw NoRow(id) }\n  return r\n}\n',
  "main.rx": 'import { NoRow, row, tag } from "./rows.rx"\nserver fn title(id: number) { let r = await row(id)\n  return tag(r.title) }\nserver fn none(id: number) { throw NoRow(id) }\nserver fn seen(id: number) { try { await row(id) } catch (e: NoRow) { return "caught " + e.message }\n  return "" }\n' + shell,
});
check("a server function names a function, an error class and a server function of other modules", !!two.client, two.said);
if (two.client) {
  check("whose database is in no client half", !/db\.js["']/.test(Object.values(two.client).join("\n")) && !/s\$server/.test(two.client.main), Object.values(two.client).join("\n").match(/.*(db\.js|s\$server).*/g));
  writeFileSync(path.join(two.at, "calls.mjs"), `${two.client.main.replaceAll("@solidjs/web/server-functions", pathToFileURL(path.join(ws, "node_modules/@solidjs/web/server-functions/dist/client.js")).href)}\nexport { sf$title as title, sf$none as none, sf$seen as seen };\n`);
  await import(pathToFileURL(path.join(two.at, "main.mjs")).href);
  const { title, none, seen } = await import(pathToFileURL(path.join(two.at, "calls.mjs")).href);
  r = await asks(() => title(1)); check("and they run", r.is === "[ONE]", r);
  r = await asks(() => title(9)); check("a failure of the one it calls reaches the page", r.failed === "no row 9", r);
  r = await asks(() => none(3)); check("so does its own, of another module's class", r.failed === "no row 3", r);
  r = await asks(() => seen(9)); check("which its `catch` tells by class", r.is === "caught no row 9", r);
}
for (const [what, main] of [
  ["that nothing uses", 'import server { read } from "./db.js"\n'],
  ["one of whose names nothing uses", 'import server { read, write } from "./db.js"\nserver fn one(id: number) { return await read(id) }\n'],
  ["whose error class alone is unused", 'import server { read, Taken } from "./db.js"\nserver fn one(id: number) { return await read(id) }\n'],
]) {
  const one = many("unused", { "main.rx": main + shell });
  check(`an \`import server\` ${what} is not in the client half`, one.client && !/db\.js["']/.test(one.client.main), one.said ?? one.client.main.match(/.*db\.js.*/g));
}
const own = many("own", { "main.rx": 'import server { read } from "./db.js"\nBASE = "seven-seven"\nKEY = BASE + "-31"\nfn sign(id: number) => KEY + id\nserver fn one(id: number) { let r = await read(id)\n  return sign(id).length }\n' + shell });
check("nor is a constant or a function that only server functions use", own.client && !/seven-seven|KEY|sign/.test(own.client.main) && /seven-seven/.test(readFileSync(path.join(own.at, "main.mjs"), "utf8")), own.said ?? own.client.main.match(/.*(seven-seven|KEY|sign).*/g));
const near = many("near", { "main.rx": 'source n := 1\nfn twice() => n * 2\nserver fn one(id: number) { return id }\nexport default component App() { <p>{twice()}</p> }\n' });
check("a function that reads a source is no trouble to a server function beside it", !!near.client, near.said);
// SF-3b: a constant is the same on both sides
const fixed = many("fixed", {
  "limits.rx": 'export LIMIT = BASE * 2\nBASE = 5\nexport STATES = [{ id: "open", rank: 1 }, { id: "closed", rank: -1 }]\nexport fn within(n: number) => n < LIMIT\n',
  "bar.rx": 'export { LIMIT, STATES as ALL } from "./limits.rx"\n',
  "main.rx": 'import { within } from "./limits.rx"\nimport { LIMIT, ALL } from "./bar.rx"\nserver fn one(n: number) { let s = ALL.find(x => x.rank > 0)\n  return { cut: within(n) ? n : LIMIT, state: s?.id, own: `${OWN.text} ${LAST}` } }\nLAST = OWN.list[1]\nOWN = { text: "own", list: [1, 2] }\nexport default component App() { <p>{LAST}{LIMIT}</p> }\n',
});
check("a server function uses constants, of its module and of others", !!fixed.client, fixed.said);
if (fixed.client) {
  writeFileSync(path.join(fixed.at, "calls.mjs"), `${fixed.client.main.replaceAll("@solidjs/web/server-functions", pathToFileURL(path.join(ws, "node_modules/@solidjs/web/server-functions/dist/client.js")).href)}\nexport { sf$one as one };\n`);
  await import(pathToFileURL(path.join(fixed.at, "main.mjs")).href);
  const { one } = await import(pathToFileURL(path.join(fixed.at, "calls.mjs")).href);
  r = [await asks(() => one(3)), await asks(() => one(30))];
  check("with their values", JSON.stringify(r) === '[{"is":{"cut":3,"state":"open","own":"own 2"}},{"is":{"cut":10,"state":"open","own":"own 2"}}]', r);
}
for (const [what, names, body] of [["a source", "isShown", "isShown(1)"], ["what is computed from it", "LATER", "LATER"], ["a call's answer", "limit", "limit()"], ["one by its name", "LIMIT", "LIMIT"]]) {
  const no = many("page", { "names.rx": 'export source shown := 1\nexport fn isShown(id: number) => id == shown\nimport pure { five } from "./five.js"\nexport LIMIT = five()\nexport fn limit() => LIMIT\nexport LATER = shown + 1\n', "main.rx": `import { ${names} } from "./names.rx"\nserver fn one() { return ${body} }\n${shell}` });
  check(`another module's name that comes to ${what} is refused`, /SERVER_CAPTURE/.test(no.said ?? ""), no.said ?? "built");
}
const promised = many("promised", { "names.rx": 'export fn key() => "k"\n', "main.rx": 'import server { key } from "./names.rx"\nserver fn one() { return key() }\n' + shell });
check("`import server` of an .rx module, which is on the page, is refused", /IMPORT_ROW_MISMATCH/.test(promised.said ?? ""), promised.said ?? "built");
console.error = log;
console.log(`${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
