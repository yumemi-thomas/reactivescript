// Fixpoint/cache order independence: the same module with its declarations permuted must get the same verdict.
import { execFileSync } from "node:child_process";
const repo = "/Users/thomas/dev/reactivescript";
const { loadModules } = await import(repo + "/ref/src/modules.ts");
const { checkModules } = await import(repo + "/ref/src/check.ts");
let seed = 12345; const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const shuffle = a => { a = [...a]; for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const N = 5;
const chain = (p, params, last, call = (i) => `${p}${i + 1}(${params.replace(/: any/g, "")})`) => Array.from({ length: N + 1 }, (_, i) => `action ${p}${i}(${params}) { ${i === N ? last : call(i)} }`);
const head = ["source count := 0", "source other := 0", "source kept: any[] := []", "source slot := () => 0", "source slot2 := () => 0", "action bump() { count := count + 1 }", "action poke() { other := other + 1 }", "action invoke(f: any) { f() }", "action ignore(f: any) { }"];
const decls = [
  ...chain("i", "f: any", "f()"),                                   // invokes
  ...chain("k", "f: any", "kept := [...kept, f]"),                  // keeps
  ...chain("h", "o: any", "o(bump)"),                               // hands
  ...chain("p", "o: any, f: any", "o(f)"),                          // passes
  ...chain("r", "o: any, f: any", "o(f)", i => `r${i + 1}((g) => o(g), f)`), // relays through closures
  "action st0(g: any) { slot := () => g }", "action st1() { slot2 := () => slot }", "action runSlot() { slot2() }",   // held sources feeding each other
  "action mutA(f: any, n: number) { mutB(f, n) }", "action mutB(f: any, n: number) { if (n > 0) { mutA(f, n - 1) } else { f() } }",
  "action mutK(f: any, n: number) { mutL(f, n) }", "action mutL(f: any, n: number) { if (n > 0) { mutK(f, n - 1) } else { kept := [...kept, f] } }",
];
const fx = s => `effect (count) { if ($0 < 4) { ${s} } }\n<p>{count}</p>`;
const hd = s => `source n := 0\n<button onClick={() => { ${s} }}>{n}</button>`;
const W = "EFFECT_WRITES_OWN_SOURCE", R = "REGION_ESCAPE";
const apps = [
  ["i0(bump)", fx("i0(bump)"), W], ["i0(poke)", fx("i0(poke)"), ""], ["k0(() => n)", hd("k0(() => n)"), R], ["k0 of a value", hd("let v = n; k0(() => v)"), ""],
  ["h0(invoke)", fx("h0(invoke)"), W], ["h0(ignore)", fx("h0(ignore)"), ""], ["p0(invoke, bump)", fx("p0(invoke, bump)"), W], ["p0(invoke, poke)", fx("p0(invoke, poke)"), ""],
  ["r0(invoke, bump)", fx("r0(invoke, bump)"), W], ["p0(k0, () => n)", hd("p0(k0, () => n)"), R], ["p0(i0, () => n)", hd("p0(i0, () => n)"), ""],
  ["st0(bump); st1(); runSlot()", fx("st0(bump); st1(); runSlot()"), W], ["mutA(bump, 2)", fx("mutA(bump, 2)"), W], ["mutK(() => n, 2)", hd("mutK(() => n, 2)"), R], ["mutA(poke, 2)", fx("mutA(poke, 2)"), ""],
];
const perms = [decls, [...decls].reverse(), ...Array.from({ length: Number(process.env.PERMS ?? 10) }, () => shuffle(decls))];
let bad = 0;
for (const [id, body, want] of apps) {
  const seen = new Map();
  const cases = perms.map((p, i) => ({ id: String(i), entry: "main.rx", files: { "main.rx": [...head, ...p].join("\n") + `\nexport default component App() {\n${body}\n}\n` } }));
  const rust = JSON.parse(execFileSync(repo + "/compiler/target/release/rxc", ["conform"], { input: JSON.stringify(cases), maxBuffer: 1 << 28 }));
  cases.forEach((c, i) => {
    const a = rust[i].error ?? rust[i].panic ?? [...new Set(rust[i].diags.map(d => d.code))].sort().join("+");
    let b; try { b = [...new Set(checkModules(loadModules("main.rx", f => c.files[f]), false).diags.map(d => d.code))].sort().join("+"); } catch (e) { b = "THROW " + e.message.slice(0, 80); }
    const k = `rust ${a || "ok"} ref ${b || "ok"}`; seen.set(k, [...(seen.get(k) ?? []), i]);
  });
  const ok = seen.size === 1 && [...seen.keys()][0] === `rust ${want || "ok"} ref ${want || "ok"}`;
  if (!ok) bad++;
  console.log((ok ? "ok   " : "BAD  ") + id.padEnd(30) + " want " + (want || "ok") + " | " + [...seen].map(([k, v]) => `${k} ×${v.length}${seen.size > 1 ? " (perms " + v.slice(0, 6).join(",") + ")" : ""}`).join(" ; "));
}
console.log(bad + " bad of " + apps.length + " apps × " + perms.length + " orders");
