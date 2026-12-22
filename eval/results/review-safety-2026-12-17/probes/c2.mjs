import { chk, clean } from "./lib.mjs";
const host = { "host.js": "", "host.d.rx": `export fn mount(): cleanup () => void instantiates
export fn poll(ms: number, f: handler () => void): cleanup () => void instantiates
export fn start(): cleanup () => void
export fn wait(): Promise<void>
export fn send(v: any): Promise<void>` };
const t = (n, top, eff, hand, pre="") => { const r = chk(n, { ...host, "main.rx": `import { mount, start, poll, wait, send } from "./host.js"
${top}
export default component App() {
  source n := 0
  ${pre}
  effect (n) { ${eff} }
  <button onClick={() => { ${hand} }}>{n}</button>
}` }); if (process.argv.includes("-v")) for (const d of r.diags) console.log("    ", d.msg.slice(0, 300)); clean(r.dir); };
const F = "fn timer() { stop = mount()\n stop }", G = "fn timer(): VoidFunction { stop = mount()\n stop }", H = "fn timer(): () => void { stop = mount()\n stop }";
t("unannotated factory, eff", F, "let t = timer(); return t", ""); t("VoidFunction factory, eff", G, "let t = timer(); return t", ""); t("() => void factory, eff", H, "let t = timer(); return t", "");
t("VoidFunction factory stmt eff", G, "timer()", ""); t("VoidFunction hand use", G, "", "let t = timer(); t()"); t("VoidFunction hand drop", G, "", "timer()");
t("VoidFunction forEach expr", G, "[1].forEach(() => timer())", "");
t("args forwarded w/ arrow", "fn every(ms: number, f: () => void): VoidFunction { stop = poll(ms, f)\n stop }", "every(5, () => { start() })", "");
// feedback / constants / peek / events
t("const seeds", "", "", "", "k = 3\n  source z := k\n  source y := k + 1");
t("const record seed", "", "", "", "k = { a: 1 }\n  source z := k.a");
t("const from fn", "fn three() => 3", "", "", "k = three()\n  source z := k");
t("peek in handler", "", "", "let x = peek(n); n := x + 1");
t("feedback guarded converge", "", "if ($0 < 5) { n := v => v + 1 }", "");
t("feedback via onFlush", "", "onFlush(() => { n := v => v + 1 })", "");
t("feedback in returned cleanup", "", "return () => { n := v => v + 1 }", "");
t("feedback after await closure", "", "let go = () => { try { await wait() } catch (e) {} ; n := v => v + 1 }; go()", "");
t("feedback in catch of promise helper", "", "save()", "", "action save() { try { await wait(); n := v => v + 1 } catch (e) {} }");
t("equal write", "", "n := $0", "");
