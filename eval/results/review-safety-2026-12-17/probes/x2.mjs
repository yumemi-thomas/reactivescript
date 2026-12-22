// the sync path: work started by a handler, double cleanups, host that registers itself and returns a release, event in a closed component
import { run, h } from "./lib.mjs";
const host = { "host.js": `import { onEffectCleanup } from "@reactivescript/runtime";
window.n = { live: 0, opened: 0, closed: 0 }; window.gates = []; window.log = [];
const raw = () => { n.live++; n.opened++; return () => { n.live--; n.closed++; }; };
export const both = () => { const off = raw(); onEffectCleanup(off); return off; };
export const start = raw;
export const note = s => { log.push(String(s)); };
export const gate = t => new Promise((res, rej) => window.gates.push({ res, rej }));`, "host.d.rx": `export fn both(): cleanup () => void
export fn start(): cleanup () => void
export fn note(s: any): void
export fn gate(t: string): Promise<string> rejects(Error)` };
const C = (eff, hand, extra = "") => ({ ...host, "main.rx": `import { both, start, note, gate } from "./host.js"
component C(props: { k: number; bump: () => void }) {
  ${extra}
  effect (props.k) { ${eff} }
  <button id="h" onClick={() => { ${hand} }}>{props.k}</button>
}
export default component App() { source k := 0
  source open := true
  source bumps := 0
  action bump() { bumps := b => b + 1 }
  <main><button id="k" onClick={() => { k := n => n + 1 }}>k</button><button id="x" onClick={() => { open := false }}>x</button><p>{bumps}</p>{if open { <C k={k} bump={bump} /> }}</main> }` });
const st = p => p.evaluate(() => [n.live, n.opened, n.closed, log.join(",")].join("/")); const go = (...ids) => async p => { const o = [await st(p)]; for (const i of ids) { if (i === "ok") await p.evaluate(() => gates.forEach(g => g.res("v"))); else if (i === "no") await p.evaluate(() => gates.forEach(g => g.rej(new Error("no")))); else await p.click("#" + i); await p.waitForTimeout(40); o.push(i + ":" + await st(p)); } return [...o, await p.textContent("p")]; };
await run("host registers and returns (documented: must be idempotent)", C("both()", ""), go("k", "x"));
await run("nested action rejection after close", C("", `try { await save() } catch (e) { note("caught " + e.message) } finally { await gate("f") catch (e) => ""; note("fin"); props.bump() }`, `action save() rejects(Error) { await gate("s") }`), go("h", "x", "no", "ok"));
await run("cleanup launches action on close that bumps parent", C("return () => { late() }", "", `action late() { try { await gate("c") } catch (e) {}; props.bump() }`), go("x", "ok"));
await run("loop of awaits continues after close", C("", `for (let i of [1,2,3]) { let r = await gate("l") catch (e) => ""; note(i) }`), go("h", "x", "ok", "ok", "ok"));
await run("plain handler started work, sibling closes twice", C("", `let s = start(); try { await gate("a") } catch (e) {} finally { s(); s() }`), go("h", "h", "x", "ok"));
await h.closeBrowser();
