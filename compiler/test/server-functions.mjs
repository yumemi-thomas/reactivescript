// 12 SF-7c: a server function answers a request that no page render started. Its app is made for that request (SV-4), the
// runtime comes with it (no global of the host's), and it is another request's neither before nor after a page has been
// rendered in the process. SF-6c: what an undeclared failure was is said on the server and not to the caller.
// The module is compiled by the crate, split by Solid's `transformDirectives`, and called over Solid's own wire: its client
// half fetches, its handler answers.
// Needs `npm run build` in compiler/ and runtime/, and ref/node_modules.   node compiler/test/server-functions.mjs
import { createRequire } from "node:module";
import { mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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
console.error = log;
console.log(`${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
