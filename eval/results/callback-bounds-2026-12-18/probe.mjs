// Probe of the callback analysis' old cutoffs (eval/results/callback-bounds-2026-12-18), both checkers, local and through a
// re-exporting two.rx (source imports). Each case has its expected verdict; the R- rows are the separate, known limitation
// (a callback called by a closure a callee returns) and are expected to stay wrong. Run from the repository root:
//   node --max-old-space-size=4096 eval/results/callback-bounds-2026-12-18/probe.mjs [filter] > out.txt
// ROOT=<a checkout> RXC=<its rxc> reruns it on another build (the "before" build of README.md); OUT=<file> writes the
// rows as JSON. Each Rust case runs alone with a 20 s timeout (TMO), so a runaway is a row, not a hang.
import { execFileSync } from "node:child_process";
const root = process.env.ROOT ?? "/Users/thomas/dev/reactivescript";
const { loadModules } = await import(root + "/ref/src/modules.ts");
const { checkModules } = await import(root + "/ref/src/check.ts");
const bin = process.env.RXC ?? root + "/compiler/target/release/rxc";

const nest = (n, inner, wrap) => { let s = inner; for (let i = 0; i < n; i++) s = wrap(s); return s; };
const leafBase = `export source count := 0
export action bump() { count := count + 1 }
export source kept: (() => number)[] := []
export action register(read: () => number) { kept := [...kept, read] }
export action invoke(f: () => void) { f() }
export fn apply(f: () => void) => f()
export fn defer(f: () => void) => () => f()
`;
const cases = [];
const add = (id, extra, body, want, names) => {
  const leaf = leafBase + extra;
  const app = "\nexport default component App() {\n" + body + "\n}";
  const all = ["count", "bump", "kept", "register", "invoke", "apply", "defer", ...names].join(", ");
  cases.push({ id: "local " + id, entry: "main.rx", files: { "main.rx": leaf + app }, want });
  cases.push({ id: "import " + id, entry: "main.rx", files: { "main.rx": `import { ${all} } from "./two.rx"` + app, "lib.rx": leaf, "two.rx": `export { ${all} } from "./lib.rx"` }, want });
};
const loop = s => `effect (count) { if ($0 < 4) { ${s} } }\n<p>{count}</p>`;
const region = s => `source show := true\nsource answer := 0\n<div>{if show { source n := 7\n<button onClick={() => { ${s} }}>keep</button> }}<button onClick={() => { show := false }}>close</button><button onClick={() => { answer := kept[0]() }}>read</button><b>{answer}</b></div>`;
const N = [1, 3, 4, 5, 7, 8, 9, 12, 20];
for (const n of N) {
  // A: inline expression closures at the call site, nested n deep
  add(`A-feedback apply-nest ${n}`, "", loop(nest(n, "apply(bump)", s => `apply(() => ${s})`)), ["EFFECT_WRITES_OWN_SOURCE"], []);
  add(`A-control apply-nest ${n}`, "", loop(nest(n, "apply(() => 0)", s => `apply(() => ${s})`)), [], []);
  // B: an fn whose parameter is called inside nested closures
  add(`B-feedback fn-nest ${n}`, `export fn deepf(f: () => void) => ${nest(n, "f()", s => `apply(() => ${s})`)}\n`, loop("deepf(bump)"), ["EFFECT_WRITES_OWN_SOURCE"], ["deepf"]);
  add(`B-control fn-nest-ignored ${n}`, `export fn deepf(f: () => void) => ${nest(n, "0", s => `apply(() => ${s})`)}\n`, loop("deepf(bump)"), [], ["deepf"]);
  add(`B2-feedback action-nest ${n}`, `export action deepa(f: () => void) { ${nest(n, "f()", s => `apply(() => ${s})`)} }\n`, loop("deepa(bump)"), ["EFFECT_WRITES_OWN_SOURCE"], ["deepa"]);
  // C: a chain of named expression closures
  const chain = Array.from({ length: n }, (_, i) => i === 0 ? `let c0 = (g: () => void) => g()` : `let c${i} = (g: () => void) => c${i - 1}(g)`).join("\n");
  add(`C-feedback closure-chain ${n}`, "", loop(chain.replaceAll("\n", "; ") + `; c${n - 1}(bump)`), ["EFFECT_WRITES_OWN_SOURCE"], []);
  add(`C-control closure-chain-ignored ${n}`, "", loop(chain.replace("=> g()", "=> 0").replaceAll("\n", "; ") + `; c${n - 1}(bump)`), [], []);
  // G2: a chain of member aliases inside an action
  const ma = Array.from({ length: n }, (_, i) => `let m${i} = ${i ? "m" + (i - 1) : "o"}.k${i}`).join("; ");
  add(`G2-feedback member-alias-chain ${n}`, `export action viamember(o: any) { ${ma}; m${n - 1}() }\n`, loop(`viamember(${Array.from({ length: n }, (_, i) => "k" + i).reduceRight((s, k) => `{${k}: ${s}}`, "bump")})`), ["EFFECT_WRITES_OWN_SOURCE"], ["viamember"]);
  // D: fields nested n deep in a named value, called by a deep path
  const path = Array.from({ length: n }, (_, i) => "k" + i);
  const rec = v => nest(n, v, s => s).length && path.reduceRight((s, k) => `{${k}: ${s}}`, v);
  add(`D-feedback field-depth ${n}`, `export action reach(o: any) { o.${path.join(".")}() }\n`, loop(`let o = ${rec("bump")}; reach(o)`), ["EFFECT_WRITES_OWN_SOURCE"], ["reach"]);
  add(`D-control field-depth-ignored ${n}`, `export action reach(o: any) { let x = o }\n`, loop(`let o = ${rec("bump")}; reach(o)`), [], ["reach"]);
  // E: list items nested n deep
  const lst = v => nest(n, v, s => `[${s}]`);
  add(`E-feedback item-depth ${n}`, `export action reachi(o: any) { o${"[0]".repeat(n)}() }\n`, loop(`let o = ${lst("bump")}; reachi(o)`), ["EFFECT_WRITES_OWN_SOURCE"], ["reachi"]);
  // F: a keeper held n deep, relayed (receiver_kept)
  add(`F-retain receiver-depth ${n}`, `export action packd(o: any, read: () => number) { o.${path.join(".")}(read) }\n`, region(`let o = ${rec("register")}; packd(o, () => n)`), ["REGION_ESCAPE"], ["packd"]);
  add(`F-control receiver-depth capture-free ${n}`, `export action packd(o: any, read: () => number) { o.${path.join(".")}(read) }\n`, region(`let o = ${rec("register")}; packd(o, () => 9)`), [], ["packd"]);
  // G: alias chain inside an action
  const al = Array.from({ length: n }, (_, i) => `let a${i} = ${i ? "a" + (i - 1) : "f"}`).join("; ");
  add(`G-feedback alias-chain ${n}`, `export action viaalias(f: () => void) { ${al}; a${n - 1}() }\n`, loop("viaalias(bump)"), ["EFFECT_WRITES_OWN_SOURCE"], ["viaalias"]);
  add(`G-retain alias-chain ${n}`, `export action keepalias(f: () => number) { ${al}; register(a${n - 1}) }\n`, region("keepalias(() => n)"), ["REGION_ESCAPE"], ["keepalias"]);
  // H: a chain of fns forwarding to the next one (fixpoint rounds)
  const fchain = m => Array.from({ length: m }, (_, i) => i === m - 1 ? `export fn h${i}(f: () => void) => f()` : `export fn h${i}(f: () => void) => h${i + 1}(f)`).join("\n") + "\n";
  const hn = n * 8;
  // value inference of a chain of fns grows faster than linearly (pre-existing, unchanged): only the short ones
  if (hn <= 32) add(`H-feedback fn-chain ${hn}`, fchain(hn), loop("h0(bump)"), ["EFFECT_WRITES_OWN_SOURCE"], Array.from({ length: hn }, (_, i) => "h" + i));
}
for (const m of [8, 60, 63, 64, 65, 66, 70, 130, 400]) {
  const achain = Array.from({ length: m }, (_, i) => i === m - 1 ? `export action q${i}(f: () => void) { f() }` : `export action q${i}(f: () => void) { q${i + 1}(f) }`).join("\n") + "\n";
  add(`H2-feedback action-chain ${m}`, achain, loop("q0(bump)"), ["EFFECT_WRITES_OWN_SOURCE"], Array.from({ length: m }, (_, i) => "q" + i));
  add(`H2-control action-chain-ignored ${m}`, achain.replace("{ f() }", "{ }"), loop("q0(bump)"), [], Array.from({ length: m }, (_, i) => "q" + i));
}
// I: an alias chain to an expression closure
for (const m of [1, 15, 16, 17, 30]) {
  const ch = ["let k0 = (g: () => void) => g()", ...Array.from({ length: m }, (_, i) => `let k${i + 1} = k${i}`)].join("; ");
  add(`I-feedback closure-alias-chain ${m}`, "", loop(ch + `; k${m}(bump)`), ["EFFECT_WRITES_OWN_SOURCE"], []);
}
// J: an equation whose value is an expression closure (module level, exported)
add("J-feedback equation closure", "export apply2 = (f: () => void) => f()\n", loop("apply2(bump)"), ["EFFECT_WRITES_OWN_SOURCE"], ["apply2"]);
add("J-feedback equation closure via pass", "export apply2 = (f: () => void) => f()\nexport fn pass<T>(v: T): T => v\n", loop("pass(apply2)(bump)"), ["EFFECT_WRITES_OWN_SOURCE"], ["apply2", "pass"]);
add("J-control equation closure ignores", "export apply2 = (f: () => void) => 0\n", loop("apply2(bump)"), [], ["apply2"]);
add("J-feedback component equation closure", "", "apply3 = (f: () => void) => f()\n" + loop("apply3(bump)"), ["EFFECT_WRITES_OWN_SOURCE"], []);
// K: a prop named through a chain of equations, in a component (O-4a lending)
for (const n of [1, 8, 9, 20]) for (const cap of [true, false]) {
  const eqs = Array.from({ length: n }, (_, i) => `  a${i} = ${i ? "a" + (i - 1) : "props.keep"}`).join("\n");
  add(`K-${cap ? "retain" : "control capture-free"} prop-alias-chain ${n}`, "",
    region("").replace(/<div>.*$/s, "") + "<div>{if show { <Child keep={register} /> }}<button onClick={() => { show := false }}>close</button><button onClick={() => { answer := kept[0]() }}>read</button><b>{answer}</b></div>",
    cap ? ["REGION_ESCAPE"] : [], []);
  for (const c of cases.slice(-2)) c.files["main.rx"] = c.files["main.rx"].replace("\nexport default component App()", `\ncomponent Child(props: { keep: (read: () => number) => void }) {\n${eqs}\n  source n := 7\n  <button onClick={() => { a${n - 1}(() => ${cap ? "n" : "9"}) }}>keep</button>\n}\nexport default component App()`);
}
// Returned closures: the known limitation (a result carries no invokes), at depth 1 and inside nested closures
add("R-returned nested 1: apply(() => defer(bump)())", "", loop("apply(() => defer(bump)())"), ["EFFECT_WRITES_OWN_SOURCE"], []);
add("R-returned nested 9", "", loop(nest(9, "defer(bump)()", s => `apply(() => ${s})`)), ["EFFECT_WRITES_OWN_SOURCE"], []);
add("R-returned defer(bump)()", "", loop("defer(bump)()"), ["EFFECT_WRITES_OWN_SOURCE"], []);
add("R-returned let d = defer(bump); d()", "", loop("let d = defer(bump); d()"), ["EFFECT_WRITES_OWN_SOURCE"], []);
add("R-control let d = defer(bump)", "", loop("let d = defer(bump)"), [], []);

const only = process.argv[2] ? new RegExp(process.argv[2]) : null;
const group = only ? cases.filter(c => only.test(c.id)) : cases;
let bad = 0;
const rows = [];
const skipRef = process.env.NOREF;
for (const c of group) {
  let rc, ref; const t0 = Date.now();
  try { const r = JSON.parse(execFileSync(bin, ["conform"], { input: JSON.stringify([c]), maxBuffer: 1 << 28, timeout: +(process.env.TMO ?? 20000) }))[0];
    rc = r.error ? ["ERR " + r.error] : r.panic ? ["PANIC"] : [...new Set(r.diags.map(d => d.code))].sort(); } catch (e) { rc = ["TIMEOUT/" + (e.signal ?? e.message.slice(0, 40))]; }
  const t1 = Date.now();
  if (skipRef) ref = c.want; else try { ref = [...new Set(checkModules(loadModules(c.entry, f => c.files[f]), false).diags.map(d => d.code))].sort(); } catch (e) { ref = ["THROW " + (e.code ?? e.message)]; }
  const t2 = Date.now();
  const ok = JSON.stringify(rc) === JSON.stringify(c.want) && JSON.stringify(ref) === JSON.stringify(c.want);
  if (!ok) bad++;
  rows.push({ id: c.id, want: c.want, rust: rc, ref, ok, rustMs: t1 - t0, refMs: t2 - t1 });
  if (!ok || process.env.ALL) console.log(ok ? "ok  " : "BAD ", c.id.padEnd(48), "rust", JSON.stringify(rc), (t1 - t0) + "ms", "ref", JSON.stringify(ref), (t2 - t1) + "ms", "want", JSON.stringify(c.want));
}
console.log(group.length, "cases,", bad, "unexpected");
if (process.env.OUT) (await import("node:fs")).writeFileSync(process.env.OUT, JSON.stringify(rows, null, 1) + "\n");
