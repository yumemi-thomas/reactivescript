// plain solid-js, no RX: does an action launched from an effect's apply hold unrelated updates?
import { h } from "./lib.mjs"; import { createRequire } from "node:module"; import path from "node:path";
const req = createRequire(path.join(h.ws, "package.json")); const esbuild = req("esbuild");
const src = eff => `
import { createSignal, createEffect, action, flush, onFlush, onSettled } from "solid-js"; import { render } from "@solidjs/web"; import { createRenderEffect } from "solid-js";
window.gates=[]; const gate=()=>new Promise(r=>window.gates.push(r));
render(()=>{ const [d,setD]=createSignal("a"); const [o,setO]=createSignal(0);
 const save=action(function*(v){ yield gate(); });
 ${eff}
 const p=document.createElement("p"); createRenderEffect(()=>d()+"|"+o(), v=>{p.textContent=v});
 window.setD=v=>{setD(v)}; window.setO=v=>{setO(v)}; return p; }, document.getElementById("app")); window.ok=1;`;
const b = await h.browser();
const N="const [,w]=createSignal(0); w(1);"; const D="const [,w]=createSignal(()=>0); w(1);";
for (const [n, e] of [["effect launch", "let first=true; createEffect(()=>d(), v=>{ if(first){first=false;return;} save(v); });"],
["effect launch nudge", "let first=true; createEffect(()=>d(), v=>{ if(first){first=false;return;} save(v); "+N+" });"],
["effect launch derived nudge", "let first=true; createEffect(()=>d(), v=>{ if(first){first=false;return;} save(v); "+D+" });"],
["onSettled launch derived nudge", "let first=true; createEffect(()=>d(), v=>{ if(first){first=false;return;} onSettled(()=>{save(v);"+D+"}); });"],
["mount launch derived nudge", "createEffect(()=>d(), v=>{ save(v);"+D+" });"],
["effect writes other + derived nudge", "let first=true; createEffect(()=>d(), v=>{ if(first){first=false;return;} save(v); setO(5); "+D+" });"]]) {
  const r = esbuild.buildSync({ stdin: { contents: src(e), resolveDir: h.ws }, bundle: true, write: false, format: "esm", conditions: ["browser", "development"], platform: "browser" });
  const p = await b.newPage(); p.on("console", m => console.log("  console", m.text().slice(0, 120))); p.on("pageerror", m => console.log("  err", String(m).slice(0, 200)));
  await p.setContent('<div id="app"></div>'); await p.addScriptTag({ content: r.outputFiles[0].text, type: "module" }); await p.waitForFunction(() => window.ok);
  const t = () => p.textContent("p"); const out = [await t()];
  await p.evaluate(() => setD("ab")); await p.waitForTimeout(30); out.push(await t()); await p.evaluate(() => setO(1)); await p.waitForTimeout(30); out.push(await t()); await p.evaluate(() => setD("abc")); await p.waitForTimeout(30); out.push(await t());
  await p.waitForTimeout(700); await p.evaluate(() => window.gates.forEach(g => g())); await p.waitForTimeout(50); out.push(await t()); console.log(n, JSON.stringify(out));
}
await h.closeBrowser();
