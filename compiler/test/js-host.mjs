// A compiled package under a JavaScript host (09 MO-13e), in Chromium and on the server: what the host's children print
// where the component reads them — by `props`, by a pattern, by a rest — and what a value prints beside them; a prop a
// `ref` closure reads is a snapshot (H-10: Solid's development build reports none); a name imported for its type alone is
// not imported when the module runs. A view a component shows (RG-4c), given by JavaScript: a function of one parameter,
// kept while what it is shown with changes; plain content and a thunk, where they are taken; one of another name; none.
// Needs what bench/run.mjs needs (the crate, the runtime's build, bench/.out/ws).   node compiler/test/js-host.mjs
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { ws, repo, workspace } from "../../bench/harness.mjs";
import { bundle } from "../../scripts/lib/bundle.mjs";

workspace();
const dir = path.join(ws, "js-host"); rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
const rxc = process.env.RXC ?? path.join(repo, `compiler/target/${process.env.RX_PROFILE ?? "release"}/rxc`), req = createRequire(path.join(ws, "package.json"));
writeFileSync(path.join(dir, "types.js"), "export {};\n");
writeFileSync(path.join(dir, "types.d.ts"), "export type T = { a: number };\nexport type N = { children: number };\n");
writeFileSync(path.join(dir, "mid.js"), "export const Mid = p => globalThis.MID(p);\n");
writeFileSync(path.join(dir, "mid.d.rx"), "export component Mid(props: { children?: View })\n");
writeFileSync(path.join(dir, "kit.rx"), `import { T } from "./types.js"
import { Mid } from "./mid.js"
export component View1(props: { children: (s: { on: boolean }) => View }) {
  source lit := false
  <p onClick={() => { lit := !lit }}><props.children on={lit} /></p>
}
export component Mixed(props: { children?: View | ((s: { on: boolean }) => View); cell?: (s: { k: string }) => View }) {
  source lit := false
  <p onClick={() => { lit := !lit }}>{if props.cell { <props.cell k="c" /> }}<props.children on={lit} /></p>
}
export component Direct(props: { children?: View, n?: number }) {
  <i>{props.children}</i>
}
export component Pattern({ children, n }: { children?: View, n?: number }) {
  <i>{children}</i>
}
export component Rest(props: { children?: View, n?: number }) {
  { n, ...rest } = props
  <i>{rest.children}</i>
}
export component Value(props: { n?: number }) {
  x: T = { a: 1 }
  <i>{props.n} {x.a}</i>
}
export component Asked(props: { children?: View }) {
  {if props.children { <b>yes</b> } else { <b>no</b> }}
}
export component Some(props: { children?: View }) {
  <b>{props.children != undefined ? "yes" : "no"}</b>
}
export component Count(p: import("./types.js").N) {
  <b>{p.children ? "yes" : "no"}</b>
}
export component Field(p: { label?: View }) {
  <label>{if p.label { <i>Y</i> } else { <i>N</i> }}{p.label ?? "D"}</label>
}
export component Inner(p: { children: View }) {
  <u>{p.children}</u>
}
export component Card(p: { t?: string }) {
  <Inner><s>{p.t ?? "hi"}</s></Inner>
}
export component Gives() {
  <Mid><s>given</s></Mid>
}
export component Ref(props: { f: (e: Element) => void }) {
  <p ref={(e: Element) => { props.f(e) }}>x</p>
}
`);
for (const target of ["dom", "ssr"]) {
  const app = JSON.parse(execFileSync(rxc, ["app", path.join(dir, "kit.rx"), "--lib", "--target", target], { encoding: "utf8", maxBuffer: 1 << 26 }));
  if (!app.modules) { console.error(JSON.stringify(app).slice(0, 2000)); process.exit(1); }
  for (const m of Object.values(app.modules)) writeFileSync(path.join(dir, `kit.${target}.mjs`), m.code);
}
let fail = 0; const check = (name, ok, got) => { if (!ok) fail++; console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n    ${JSON.stringify(got)}`}`); };
const CASES = [["none"], ["undefined", undefined, ""], ["null", null, ""], ["false", false, ""], ["true", true, ""], ["text", "a", "a"], ["a number", 0, "0"], ["a list of text", ["a", "b"], "ab"], ["text and a number", ["a", 1], "a1"], ["a function", "fn", "f"]];
writeFileSync(path.join(dir, "cases.mjs"), `import { createComponent } from "solid-js";
const CASES = ${JSON.stringify(CASES.map(([n, v]) => [n, v === undefined ? "undefined" : v]))};
export const views = lib => ["Direct", "Pattern", "Rest"].flatMap(C => CASES.map(([n, v]) => () => createComponent(lib[C], n === "none" ? {} : { children: n === "undefined" ? undefined : n === "a function" ? () => "f" : v })));
`);
const want = ["Direct", "Pattern", "Rest"].flatMap(() => CASES.map(([, , w]) => w ?? ""));
// (the scripts are Rolldown's, scripts/lib/bundle.mjs: a module's text, the folder it stands in, the conditions it is resolved with)
const build = async o => ({ outputFiles: [{ text: await bundle(ws, { dir: o.stdin.resolveDir, conditions: o.conditions, code: o.stdin.contents }) }] });
const r = await build({ stdin: { resolveDir: dir, contents: `import kit from "./kit.dom.mjs"; import { views } from "./cases.mjs"; import { library } from "@reactivescript/runtime"; import { createSignal, createComponent } from "solid-js"; import { render } from "@solidjs/web";
const lib = library(kit, "kit/kit"); window.shown = views(lib).map(v => { const at = document.createElement("div"); render(v, at); return at.textContent; });
const at = document.createElement("div"); render(() => createComponent(lib.Value, {}), at); window.value = at.textContent;
const [g] = createSignal(1); window.seen = 0; render(() => createComponent(lib.Ref, { get f() { g(); return () => { window.seen++; }; } }), document.createElement("div"));` }, bundle: true, write: false, format: "esm", conditions: ["browser", "development"], logLevel: "error" });
const views = await build({ stdin: { resolveDir: dir, contents: `import kit from "./kit.dom.mjs"; import { library } from "@reactivescript/runtime"; import { createSignal, createComponent, merge, flush } from "solid-js"; import { render } from "@solidjs/web";
const lib = library(kit, "kit/kit"); let made = 0; const el = t => { made++; const b = document.createElement("b"); b.textContent = t; return b; };
const b1 = s => { const b = el(""); const i = document.createElement("i"); b.append(i); Object.defineProperty(b, "s", { value: s }); return [b, () => s.on ? "on" : "off"]; };
const at = () => { const d = document.createElement("div"); document.body.append(d); return d; }; const out = window.views = [];
const run = (C, props, n = 2) => { const d = at(); made = 0; const end = render(() => createComponent(lib[C], props), d); const seen = [d.textContent]; for (let i = 0; i < n; i++) { d.querySelector("p").click(); flush(); seen.push(d.textContent); } out.push([seen.join(" "), made]); end(); out[out.length - 1].push(d.textContent); };
run("View1", { children: b1 }); run("View1", merge({}, { children: b1 })); run("Mixed", { children: b1 }); run("Mixed", { get children() { return el("plain"); } }); run("Mixed", { children: () => "thunk" }); run("Mixed", { children: ["a", 1, "b"] }); run("Mixed", {}); run("Mixed", { children: undefined, cell: s => s.k }); run("Mixed", { cell: s => [s.k, "!"], children: b1 }); run("View1", { children: (s = {}) => b1(s) }); run("View1", { children: (...a) => b1(a[0]) }); run("View1", { children: () => el("none") });
const [f, set] = createSignal(() => b1); const d = at(); render(() => createComponent(lib.Mixed, { get children() { return f(); } }), d); const before = d.textContent; set(() => s => [() => s.on ? "ON" : "OFF"]); flush(); const mid = d.textContent; set("text"); flush(); out.push([before, mid, d.textContent]);` }, bundle: true, write: false, format: "esm", conditions: ["browser", "development"], logLevel: "error" });
const browser = await req("playwright").chromium.launch(); const page = await browser.newPage(); const said = [];
page.on("console", m => { if (m.type() !== "log") said.push(m.text().split("\n")[0]); }); page.on("pageerror", e => said.push(e.message));
await page.setContent("<p></p>"); await page.addScriptTag({ type: "module", content: r.outputFiles[0].text }); await page.waitForTimeout(100);
const got = await page.evaluate(() => [window.shown, window.value, window.seen]);
check("children of a JavaScript host, in the browser", JSON.stringify(got[0]) === JSON.stringify(want), [got[0], want]);
check("a value prints as it did, beside a name imported for its type (`undefined` as nothing, as JSX has it: 11 `show`)", got[1] === " 1", got[1]);
check("a `ref` closure's read of a prop is a snapshot", got[2] === 1 && !said.some(s => /STRICT_READ/.test(s)), [got[2], said]);
{
  const page = await browser.newPage(); const said = []; page.on("console", m => { if (m.type() !== "log") said.push(m.text().split("\n")[0]); }); page.on("pageerror", e => said.push(e.message));
  await page.setContent("<p></p>"); await page.addScriptTag({ type: "module", content: views.outputFiles[0].text }); await page.waitForTimeout(100);
  const got = await page.evaluate(() => window.views);
  const want = [["off on off", 1, ""], ["off on off", 1, ""], ["off on off", 1, ""], ["plain plain plain", 1, ""], ["thunk thunk thunk", 0, ""], ["a1b a1b a1b", 0, ""], ["  ", 0, ""], ["c c c", 0, ""], ["c!off c!on c!off", 1, ""], ["off on off", 1, ""], ["off on off", 1, ""], ["none none none", 1, ""], ["off", "OFF", "text"]];
  check("a view given by a JavaScript host (RG-4c)", JSON.stringify(got) === JSON.stringify(want) && !said.length, [got, want, said]);
}
// RG-4c: whether a view was given, asked of what JavaScript gives. A value answers as JavaScript does (Solid's
// `props.children ? … : …`): undefined, null, false, 0, "" are nothing given, [] is; `!= undefined` asks only that. A getter
// (JSX content) is read, as Solid reads it, and what it answers is asked (so it is made once to answer: `made`); a host
// that would rather not offers `slot`, which is not made. Children whose type says a number are a number: ordinary truth,
// read.
const ASKED = `const count = () => { window.made = (window.made ?? 0) + 1; };
const G = () => ({ get children() { count(); return "g"; } });
const S = () => ({ get children() { return slot(() => { count(); return "s"; }); } });
const GIVEN = [["none", {}], ["undefined", { children: undefined }], ["null", { children: null }], ["false", { children: false }], ["0", { children: 0 }], ["empty text", { children: "" }], ["[]", { children: [] }], ["text", { children: "t" }], ["a getter", G()], ["a slot", S()], ["a slot handed on", merge({ n: 1 }, S())]];
export const asked = (lib, text) => [["Asked", "Some"].map(C => GIVEN.map(([, p]) => text(() => createComponent(lib[C], p))).join(" ")), [{ children: 0 }, { children: 1 }, { get children() { return 0; } }].map(p => text(() => createComponent(lib.Count, p))).join(" ")];`;
const wantAsked = [["no no no no no no yes yes yes yes yes", "no no yes yes yes yes yes yes yes yes yes"], "no yes no"];   // (`!= undefined` of `null`: yes — the language's `!=` is strict)
writeFileSync(path.join(dir, "asked.mjs"), `import { createComponent, merge } from "solid-js";\nimport { slot } from "@reactivescript/runtime";\nglobalThis.window ??= globalThis;\n${ASKED}\n`);
{
  const b = await build({ stdin: { resolveDir: dir, contents: `import kit from "./kit.dom.mjs"; import { asked } from "./asked.mjs"; import { library } from "@reactivescript/runtime"; import { render } from "@solidjs/web";
const lib = library(kit, "kit/kit"); window.asked = asked(lib, v => { const at = document.createElement("div"); render(v, at); return at.textContent; });` }, bundle: true, write: false, format: "esm", conditions: ["browser", "production"], minify: true, define: { "process.env.NODE_ENV": '"production"' }, logLevel: "error" });
  const page = await browser.newPage(); const said = []; page.on("console", m => { if (m.type() !== "log") said.push(m.text().split("\n")[0]); }); page.on("pageerror", e => said.push(e.message));
  await page.setContent("<p></p>"); await page.addScriptTag({ type: "module", content: b.outputFiles[0].text }); await page.waitForTimeout(100);
  const got = await page.evaluate(() => [window.asked, window.made ?? 0]);
  check("whether a view was given, asked of a JavaScript host (RG-4c): production, in the browser", JSON.stringify(got) === JSON.stringify([wantAsked, 2]) && !said.length, [got, wantAsked, said]);
}
await browser.close();
{
  writeFileSync(path.join(dir, "asked-server.mjs"), `import kit from "./kit.ssr.mjs"; import { asked } from "./asked.mjs"; import { library } from "@reactivescript/runtime"; import { renderToString } from "@solidjs/web";
const lib = library(kit, "kit/kit"); console.log(JSON.stringify([asked(lib, v => renderToString(v).replace(/<!--.*?-->|<[^>]*>/g, "")), globalThis.made ?? 0]));`);
  const s = spawnSync(process.execPath, ["asked-server.mjs"], { cwd: dir, encoding: "utf8", timeout: 60000 });
  const got = s.status === 0 ? JSON.parse(s.stdout.trim().split("\n").pop()) : [];
  check("whether a view was given, asked of a JavaScript host (RG-4c): on the server", JSON.stringify(got) === JSON.stringify([wantAsked, 2]), [got, s.stderr.slice(-600)]);
}
// RG-4c: what JavaScript keeps of what it read while it was asked. A view that is asked for is not made, and JavaScript
// between the one that gives and the one that asks may keep what it read then (`cached ??= props.children`, a getter that
// makes once): what it holds is the view's maker — a function, which Solid shows as it shows any child that is one — so
// what it shows later is the view, not the nothing an answer was made of. In the browser (both builds), on the server,
// and where the browser takes over what the server made.
const KEPT = `const C = createComponent, once = f => { let c, d = false; return () => d ? c : (d = true, c = f()); };
const giv = (L, f) => () => { globalThis.MID = f; return C(L.Gives, {}); };
export const kept = L => ({
  "a getter that makes a component once": () => { const o = once(() => C(L.Card, {})); return C(L.Field, { get label() { return o(); } }); },
  "icon ??= <Card />": () => { let icon; return C(L.Field, { get label() { return icon ??= C(L.Card, { t: "hi" }); } }); },
  "this.k ??= props.children": giv(L, p => C(L.Field, { k: undefined, get label() { return this.k ??= p.children; } })),
  "children read once": giv(L, p => { const o = once(() => p.children); return C(L.Field, { get label() { return o(); } }); }),
  "a component with them, made once": giv(L, p => { const o = once(() => C(L.Inner, { get children() { return p.children; } })); return C(L.Field, { get label() { return o(); } }); }),
  "children whose length is read": giv(L, p => C(L.Field, { get label() { const c = p.children; return Array.isArray(c) && c.length === 0 ? undefined : c; } })),
  "children in a memo": giv(L, p => { const m = createMemo(() => p.children); return C(L.Field, { get label() { return m(); } }); }),
  "children handed on": giv(L, p => C(L.Field, { get label() { return p.children; } })),
});`;
const wantKept = ["Yhi", "Yhi", "Ygiven", "Ygiven", "Ygiven", "Ygiven", "Ygiven", "Ygiven"];
writeFileSync(path.join(dir, "kept.mjs"), `import { createComponent, createMemo } from "solid-js";\nglobalThis.window ??= globalThis;\n${KEPT}\n`);
{
  writeFileSync(path.join(dir, "kept-server.mjs"), `import kit from "./kit.ssr.mjs"; import { kept } from "./kept.mjs"; import { library } from "@reactivescript/runtime"; import { renderToString, generateHydrationScript } from "@solidjs/web";
const lib = library(kit, "kit/kit"); console.log(JSON.stringify([generateHydrationScript(), Object.values(kept(lib)).map(v => renderToString(v))]));`);
  const out = spawnSync(process.execPath, ["kept-server.mjs"], { cwd: dir, encoding: "utf8", timeout: 60000 });
  const [script, html] = out.status === 0 ? JSON.parse(out.stdout.trim().split("\n").pop()) : ["", []];
  check("what JavaScript kept of a view it read while asked (RG-4c): on the server", JSON.stringify(html.map(h => h.replace(/<!--.*?-->|<[^>]*>/g, ""))) === JSON.stringify(wantKept), [html, out.stderr.slice(-600)]);
  const browser = await req("playwright").chromium.launch();
  for (const mode of ["development", "production"]) {
    const r = await build({ stdin: { resolveDir: dir, contents: `import kit from "./kit.dom.mjs"; import { kept } from "./kept.mjs"; import { library } from "@reactivescript/runtime"; import { flush } from "solid-js"; import { render, hydrate } from "@solidjs/web";
const lib = library(kit, "kit/kit"); window.kept = Object.values(kept(lib)).map(v => { const at = document.createElement("div"); render(v, at); flush(); return at.textContent; });
const i = Number(document.body.dataset.i); if (i >= 0) { const at = document.getElementById("app"), was = at.querySelector("s"); hydrate(Object.values(kept(lib))[i], at); flush(); window.hydrated = [at.textContent, was === at.querySelector("s")]; }` }, bundle: true, write: false, format: "esm", conditions: ["browser", mode], define: { "process.env.NODE_ENV": JSON.stringify(mode) }, minify: mode === "production", logLevel: "error" });
    const open = async body => { const page = await browser.newPage(); const said = []; page.on("console", m => { if (m.type() !== "log") said.push(m.text().split("\n")[0]); }); page.on("pageerror", e => said.push(e.message)); await page.setContent(body); await page.addScriptTag({ type: "module", content: r.outputFiles[0].text }); await page.waitForTimeout(100); const got = await page.evaluate(() => [window.kept, window.hydrated]); await page.close(); return [got, said]; };
    const [[shown], said] = await open(`<body data-i="-1"><p></p></body>`);
    check(`what JavaScript kept of a view it read while asked (RG-4c): ${mode}, in the browser`, JSON.stringify(shown) === JSON.stringify(wantKept) && !said.length, [shown, said]);
    const taken = [], notes = [];
    for (let i = 0; i < wantKept.length; i++) { const [[, h], said] = await open(`<head>${script}</head><body data-i="${i}"><div id="app">${html[i]}</div></body>`); taken.push(h); notes.push(...said); }
    check(`what JavaScript kept of a view it read while asked (RG-4c): ${mode}, taken over from the server`, JSON.stringify(taken) === JSON.stringify(wantKept.map(w => [w, true])) && !notes.length, [taken, notes]);
  }
  await browser.close();
}
writeFileSync(path.join(dir, "server.mjs"), `import kit from "./kit.ssr.mjs"; import { views } from "./cases.mjs"; import { library } from "@reactivescript/runtime"; import { createComponent } from "solid-js"; import { renderToString } from "@solidjs/web";
const lib = library(kit, "kit/kit"); const text = v => renderToString(v).replace(/<!--.*?-->|<[^>]*>/g, "");
console.log(JSON.stringify([views(lib).map(text), text(() => createComponent(lib.Value, {}))]));`);
const s = spawnSync(process.execPath, ["server.mjs"], { cwd: dir, encoding: "utf8", timeout: 60000 });
const [shown, value] = s.status === 0 ? JSON.parse(s.stdout.trim().split("\n").pop()) : [];
check("children of a JavaScript host, on the server", JSON.stringify(shown) === JSON.stringify(want) && value === " 1", [shown, want, value, s.stderr.slice(-600)]);
// a view given to a JavaScript component that provides (RG-7a): its context is for what is in it, in the browser, on the
// server and where the browser takes over what the server made
{
  writeFileSync(path.join(dir, "v.d.rx"), "export component V(props: { after: Component; children: (x: string) => View })\n");
  writeFileSync(path.join(dir, "v.js"), `import { children, createComponent } from "solid-js";\nexport const V = p => children(() => [p.children("a"), p.children("b"), createComponent(p.after, {})]);\n`);
  writeFileSync(path.join(dir, "views.rx"), `import { V } from "./v.js"
context c: string = "o"
component R() {
  <u>{use c}</u>
}
export component Two() {
  source n := 1
  <p onClick={() => { n := v => v + 1 }}><V after={R}>{view (x) {
    provide c = x
    <R /><b>{n}</b>
    {if n > 1 { <R /> }}
  }}</V></p>
}
`);
  for (const target of ["dom", "ssr"]) for (const m of Object.values(JSON.parse(execFileSync(rxc, ["app", path.join(dir, "views.rx"), "--lib", "--target", target], { encoding: "utf8" })).modules)) writeFileSync(path.join(dir, `views.${target}.mjs`), m.code);
  writeFileSync(path.join(dir, "views-server.mjs"), `import kit from "./views.ssr.mjs"; import { library } from "@reactivescript/runtime"; import { createComponent } from "solid-js"; import { renderToString, generateHydrationScript } from "@solidjs/web";
console.log(JSON.stringify([generateHydrationScript(), renderToString(() => createComponent(library(kit, "kit/views").Two, {}))]));`);
  const out = spawnSync(process.execPath, ["views-server.mjs"], { cwd: dir, encoding: "utf8", timeout: 60000 });
  const [script, html] = out.status === 0 ? JSON.parse(out.stdout.trim().split("\n").pop()) : ["", ""];
  const browser = await req("playwright").chromium.launch();
  for (const mode of ["development", "production"]) for (const how of ["render", "hydrate"]) {
    const r = await build({ stdin: { resolveDir: dir, contents: `import kit from "./views.dom.mjs"; import { library } from "@reactivescript/runtime"; import { createComponent, flush } from "solid-js"; import { render, hydrate } from "@solidjs/web";
const at = document.getElementById("app"), first = at.querySelector("b"), seen = []; const end = ${how}(() => createComponent(library(kit, "kit/views").Two, {}), at); flush(); seen.push(at.textContent);
at.querySelector("p").click(); flush(); seen.push(at.textContent, ${how === "hydrate" ? `first === at.querySelector("b")` : "true"}); end(); window.seen = seen;` }, bundle: true, write: false, format: "esm", conditions: ["browser", mode], logLevel: "error" });
    const page = await browser.newPage(); const said = []; page.on("console", m => { if (m.type() !== "log") said.push(m.text().split("\n")[0]); }); page.on("pageerror", e => said.push(e.message));
    await page.setContent(`<head>${script}</head><body><div id="app">${how === "hydrate" ? html : ""}</div></body>`); await page.addScriptTag({ type: "module", content: r.outputFiles[0].text }); await page.waitForTimeout(100);
    const got = await page.evaluate(() => window.seen);
    check(`a view that provides, given to JavaScript (RG-7a): ${how}, ${mode}`, JSON.stringify(got) === JSON.stringify(["a1b1o", "a2ab2bo", true]) && !said.length, [got, said, html, out.stderr.slice(-400)]);
    await page.close();
  }
  await browser.close();
}
// rx-lib ships the modules a package imports for their types alone: with no row, with one, and where there are only types
{
  const pkg = path.join(dir, "pkg"); mkdirSync(path.join(pkg, "src"), { recursive: true });
  const put = (name, text) => writeFileSync(path.join(pkg, name), text);
  put("package.json", JSON.stringify({ name: "kit", type: "module", peerDependencies: { "solid-js": "^2.0.0", "@solidjs/web": "^2.0.0", "@reactivescript/runtime": "*" } }));
  put("src/bare.js", "export {};\n"); put("src/bare.d.ts", `import type { Deep } from "./deep.js";\nexport type Bare = { deep: Deep };\n`);
  put("src/deep.d.ts", "export type Deep = number;\n");
  put("src/rows.js", "export {};\n"); put("src/rows.d.ts", "export type Row = { a: string };\n"); put("src/rows.d.rx", "export type Row = { a: string }\n");
  put("src/index.rx", `import { Bare } from "./bare.js"\nimport { Row } from "./rows.js"\nexport component A(props: { b: Bare, r: Row }) {\n  <i>{props.b.deep}{props.r.a}</i>\n}\n`);
  process.env.RXC = rxc; process.env.RX_TSC = path.join(repo, "tooling/rx-language-server/bin/tsc.js");
  const b = (await import("../lib.mjs")).build(pkg, { write: true });
  const missing = ["bare.d.ts", "bare.js", "deep.d.ts", "rows.d.ts", "rows.d.rx"].filter(x => !existsSync(path.join(pkg, "dist", x)));
  check("rx-lib ships what a package imports for its types alone", b.ok && !missing.length, [b.problems, missing]);
}
// MO-10f (2026-11-28): a result read by its parts, whose `ref` part is a value to `.rx`, is the library's own object where it
// is handed whole to JavaScript — a JS fn's argument, inside a record given to one, a JS component's prop — and a method
// of it keeps its `this`, called on the name or read through the `.rx` view (`[picker][0].label()`). The view was handed
// over (`p.files is not a function`, found by the review of 25a35680) and `lazy` read a method off the object unbound
// (`n=undefined`). On the server and in the browser.
{
  writeFileSync(path.join(dir, "acc.js"), `import { createSignal } from "solid-js";
class Picker { constructor() { const [f] = createSignal(["a.png"]); this.files = f; this.n = 5; } label() { return "n=" + this.n; } }
export function createPicker() { return new Picker(); }
export function describe(p) { return p.files().length + " via helper"; }
export function nested(o) { return o.p.files()[0]; }
export const Shown = props => () => props.p.files().join(",");
`);
  writeFileSync(path.join(dir, "acc.d.rx"), `export fn createPicker(): { files: ref string[]; label: () => string } instantiates
export pure fn describe(p: { files: () => string[] }): string
export pure fn nested(o: { p: { files: () => string[] } }): string
export component Shown(props: { p: { files: () => string[] } })
`);
  writeFileSync(path.join(dir, "parts.rx"), `import { createPicker, describe, nested, Shown } from "./acc.js"
export component Parts() {
  picker = createPicker()
  <p>{picker.files.length}|{describe(picker)}|{nested({ p: picker })}|{picker.label()}|{[picker][0].label()}|<Shown p={picker} /></p>
}
`);
  for (const target of ["dom", "ssr"]) for (const m of Object.values(JSON.parse(execFileSync(rxc, ["app", path.join(dir, "parts.rx"), "--lib", "--target", target], { encoding: "utf8" })).modules)) writeFileSync(path.join(dir, `parts.${target}.mjs`), m.code);
  const want = "1|1 via helper|a.png|n=5|n=5|a.png";
  writeFileSync(path.join(dir, "parts-server.mjs"), `import kit from "./parts.ssr.mjs"; import { library } from "@reactivescript/runtime"; import { createComponent } from "solid-js"; import { renderToString } from "@solidjs/web";
console.log(renderToString(() => createComponent(library(kit, "kit/parts").Parts, {})).replace(/<!--.*?-->|<[^>]*>/g, ""));`);
  const out = spawnSync(process.execPath, ["parts-server.mjs"], { cwd: dir, encoding: "utf8", timeout: 60000 });
  check("a result read by its parts, handed whole to JavaScript (MO-10f): on the server", out.stdout.trim() === want, [out.stdout.trim(), out.stderr.slice(-600)]);
  const browser = await req("playwright").chromium.launch();
  for (const mode of ["development", "production"]) {
    const r = await build({ stdin: { resolveDir: dir, contents: `import kit from "./parts.dom.mjs"; import { library } from "@reactivescript/runtime"; import { createComponent, flush } from "solid-js"; import { render } from "@solidjs/web";
const at = document.createElement("div"); render(() => createComponent(library(kit, "kit/parts").Parts, {}), at); flush(); window.parts = at.textContent;` }, bundle: true, write: false, format: "esm", conditions: ["browser", mode] });
    const page = await browser.newPage(); const said = []; page.on("console", m => { if (m.type() !== "log") said.push(m.text().split("\n")[0]); }); page.on("pageerror", e => said.push(e.message));
    await page.setContent("<p></p>"); await page.addScriptTag({ type: "module", content: r.outputFiles[0].text }); await page.waitForTimeout(100);
    const got = await page.evaluate(() => window.parts);
    check(`a result read by its parts, handed whole to JavaScript (MO-10f): ${mode}, in the browser`, got === want && !said.length, [got, said]);
    await page.close();
  }
  await browser.close();
}
console.log(fail ? `${fail} failed` : "ok");
process.exit(fail ? 1 : 0);
