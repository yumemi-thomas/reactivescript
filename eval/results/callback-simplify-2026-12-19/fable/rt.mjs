// Runtime evidence in Chromium (dev + prod): programs the checker accepts, built with `rxc app --target dom --spa`.
import fs from "node:fs"; import path from "node:path"; import { createRequire } from "node:module"; import { spawnSync } from "node:child_process";
const root = "/Users/thomas/dev/reactivescript", bin = root + "/compiler/target/release/rxc";
const w = path.join(import.meta.dirname, "rtws"); fs.rmSync(w, { recursive: true, force: true }); fs.mkdirSync(w + "/node_modules/@reactivescript/runtime", { recursive: true });
const src = root + "/bench/misuse/.out/ws/node_modules";
for (const p of ["solid-js", "@solidjs", "esbuild", "@esbuild", "seroval", "seroval-plugins"]) if (fs.existsSync(src + "/" + p)) fs.symlinkSync(src + "/" + p, w + "/node_modules/" + p);
for (const p of ["dist", "package.json", "rx-lib.d.ts"]) fs.cpSync(root + "/runtime/" + p, w + "/node_modules/@reactivescript/runtime/" + p, { recursive: true });
const req = createRequire(w + "/main.js");
process.env.PLAYWRIGHT_BROWSERS_PATH ??= root + "/compiler/node_modules/.ms-playwright";
const lib = `export source count := 0
export source kept: (() => number)[] := []
export action bump() { count := count + 1 }
export action invoke(f: any) { f() }
export action ignore(f: any) { }
export action call(o: any) { o() }
export action register(read: () => number) { kept := [...kept, read] }
export action hof(o: any, f: any) { o(f) }
export action hofAns(o: any, f: any) { o(f)() }
export action hof3(o: any, f: any) { o(0, 1, f) }
export action viaClos(f: any) { let r = () => f(); r() }
export action hofChoice(o: any, f: any, c: boolean) { let g = c ? o : ignore; g(f) }
export action relayChoice(send: any, read: any, c: boolean) { let g = c ? send : ignore; g(read) }
export action regThunk(t: any) { register(t()) }
export action relay3(send: any, read: any) { send(0, 1, read) }
`;
const fx = s => `effect (count) { if ($0 < 4) { ${s} } }\n<p>{count}</p>`;
const typed = (types, t, init, eff, click) => [`${types}\nsource f: ${t} := ${init}\naction install(h: ${t}) { f := () => h }`, `effect (count, f) { if ($0 < 4) { ${eff} } }\n<button id="go" onClick={() => { ${click} }}>{count}</button>`];
const life = s => `source disposed := false
source show := true
source answer := 0
<div>{if show { source n := 7
effect () { return () => { disposed := true } }
<button id="keep" onClick={() => { ${s} }}>keep</button> }}<button id="close" onClick={() => { show := false }}>close</button><button id="read" onClick={() => { answer := kept[0]() }}>read</button><b>{answer}</b><i>{disposed ? "disposed" : "live"}</i></div>`;
// [id, top, body, clicks, what a sound program would show]
const plan = [
  ["control safe: ignore(bump)", "", fx("ignore(bump)"), [], "0"],
  ["control (must be refused): invoke(bump)", "", fx("invoke(bump)"), [], "refused"],
  ["NEW hofAns(identity, bump)", "", fx("hofAns((g) => g, bump)"), [], "0"],
  ["NEW hof3(rest closure, bump)", "", fx("hof3((a, ...gs) => gs[1](), bump)"), [], "0"],
  ["OLD viaClos(bump)", "", fx("viaClos(bump)"), [], "0"],
  ["OLD hofChoice(invoke, bump, true)", "", fx("hofChoice(invoke, bump, true)"), [], "0"],
  ["TYPE generic default Box", ...typed("type Box<T = () => void> = { v: T }", "Box", "{ v: () => {} }", "$1.v()", "install({ v: bump })"), ["go"], "0"],
  ["TYPE { name: string }", ...typed("", "{ name: string }", '{ name: "" }', "call($1)", "install(bump)"), ["go"], "refused or TS error"],
  ["TYPE conditional naming a function alias", ...typed("type F = () => void\ntype Sel<T> = T extends string ? F : number", "Sel<string>", "() => {}", "$1()", "install(bump)"), ["go"], "0"],
  ["control lifetime (must be refused): register(() => n)", "", life("register(() => n)"), ["keep", "close", "read"], "refused"],
  ["LIFE relayChoice(register, () => n, true)", "", life("relayChoice(register, () => n, true)"), ["keep", "close", "read"], "refused"],
  ["LIFE regThunk(() => () => n)", "", life("regThunk(() => () => n)"), ["keep", "close", "read"], "refused"],
  ["LIFE relay3((a, ...gs) => register(gs[1]), () => n)", "", life("relay3((a, ...gs) => register(gs[1]), () => n)"), ["keep", "close", "read"], "refused"],
];
const browser = await req(root + "/compiler/node_modules/playwright").chromium.launch();
const entry = w + "/main.rx", out = [];
try {
  for (const [id, top, body, clicks, sound] of plan) {
    fs.writeFileSync(entry, lib + top + "\nexport default component App() {\n" + body + "\n}\n");
    const r = spawnSync(bin, ["app", entry, "--target", "dom", "--spa"], { encoding: "utf8", maxBuffer: 1 << 26 });
    const app = JSON.parse(r.stdout);
    if (!app.modules) { const c = [...new Set((app.diagnostics ?? []).map(d => d.code))].join(","); console.log(`${id}\n    refused before it runs: ${c}`); out.push({ id, refused: c }); continue; }
    fs.writeFileSync(w + "/built.js", app.modules[app.entry ?? entry].code);
    const row = { id, sound };
    for (const mode of ["production", "development"]) {
      const js = req("esbuild").buildSync({ stdin: { contents: 'import main from "./built.js";import {createApp} from "@reactivescript/runtime";const a=createApp({root:document.body});a.mount(main(a))', resolveDir: w },
        logLevel: "silent", bundle: true, write: false, platform: "browser", conditions: ["browser", mode], define: { "process.env.NODE_ENV": JSON.stringify(mode) } }).outputFiles[0].text;
      const page = await browser.newPage(), log = (row[mode] = []);
      page.on("pageerror", e => log.push("error: " + String(e).slice(0, 160)));
      page.on("console", m => { if (m.type() === "error" || m.type() === "warning") log.push(m.type() + ": " + m.text().slice(0, 160)); });
      await page.addScriptTag({ content: js });
      await page.waitForTimeout(150);
      log.push("shows " + JSON.stringify((await page.locator("body").innerText()).replace(/\s+/g, "")));
      for (const b of clicks) { try { await page.locator("#" + b).click({ timeout: 1500 }); } catch (e) { log.push("click " + b + " failed"); } await page.waitForTimeout(100); log.push(b + " → " + JSON.stringify((await page.locator("body").innerText()).replace(/\s+/g, ""))); }
      await page.close();
    }
    console.log(`${id}   [accepted and built; a sound program: ${sound}]\n    prod: ${row.production.join(" | ")}\n    dev : ${row.development.join(" | ")}`);
    out.push(row);
  }
} finally { await browser.close(); fs.writeFileSync(path.join(import.meta.dirname, "runtime-evidence.json"), JSON.stringify(out, null, 2)); fs.rmSync(w, { recursive: true, force: true }); }
