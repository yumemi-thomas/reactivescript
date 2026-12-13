// 10 SV-7f, 12 SF-5d (2026-12-02): the platform from @reactivescript/std. The study of what stands between `.rx` and real
// users (rx-remaining, `probes/g`) wrote 30 one-line handlers of the kind every app has; 19 of them were UNBOUND, and the
// way through was a `.js` glue module of the app's own. Each line here is checked by both checkers as written: where it
// is UNBOUND, the message prints the import to paste, the import is pasted as printed, and the line is checked again — no
// name of it is UNBOUND, and it is accepted (or refused only by the language's own rule for what it does: a failure no
// one catches, an `await` inside an expression; the line written as the message says is accepted). Then what must stay
// refused: a read of the browser's own objects where a view or an equation keeps it, in a fn, in a server fn; and io
// calls kept by a view. Last, an app made of the accepted lines runs in Chromium, in Solid's development and production
// builds, and on the server.   node compiler/test/platform.mjs   (needs what bench/run.mjs needs)
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ws, workspace, both, Runner } from "../../bench/harness.mjs";

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");
workspace();
const dir = path.join(ws, "platform"); rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
// std as an install has it (a copy: both checkers read its rows from node_modules)
cpSync(path.join(repo, "std/package.json"), path.join(dir, "node_modules/@reactivescript/std/package.json"));
cpSync(path.join(repo, "std/src"), path.join(dir, "node_modules/@reactivescript/std/src"), { recursive: true });

let pass = 0, fail = 0;
const check = (name, ok, got) => { ok ? pass++ : fail++; console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n    ${String(typeof got === "string" ? got : JSON.stringify(got)).slice(0, 700)}`}`); return !!ok; };
let seq = 0;
const file = src => { const f = path.join(dir, `p${++seq}.rx`); writeFileSync(f, src); return f; };
const codes = r => r.diagnostics.map(d => d.code);
const show = r => `crate: ${codes(r.crate).join(",") || "accepted"} / ref: ${codes(r.ref).join(",") || "accepted"} — ${r.crate.diagnostics.map(d => d.message).join(" | ").slice(0, 500)}`;
const app = body => `export default component App() {\n  source out := ""\n  <button onClick={() => { ${body} }}>{out}</button>\n}\n`;

// rx-remaining's probes/g, g01–g30, as written there
const LINES = [
  "let w = window.innerWidth; out := String(w)", 'let e = document.querySelector("#a"); out := String(e)', "out := navigator.language",
  'let r = await fetch("/a"); out := await r.text()', "console.log(out)", "out := JSON.stringify(Object.keys({ a: 1 }))",
  'out := String(parseInt("3") + Number("4"))', "out := crypto.randomUUID()", 'let u = new URL("https://a.b/c"); out := u.pathname',
  'let p = new URLSearchParams("a=1"); out := p.get("a") ?? ""', "out := location.pathname", "history.back()", 'alert("x")',
  'requestAnimationFrame(() => { out := "f" })', "out := String(performance.now())",
  "let xs = await Promise.all([Promise.resolve(1)]); out := String(xs.length)", 'out := encodeURIComponent("a b")',
  "let c = new AbortController(); c.abort()", "let m = new Map(); out := String(m.size)", "let s = new Set([1]); out := String(s.size)",
  "out := structuredClone(out)", 'sessionStorage.setItem("a", out)', "out := String(Array.from({ length: 3 }).length)",
  "navigator.clipboard.writeText(out)", 'let s = "a"; s := s + "b"; out := s', 'let fd = new FormData(); out := String(fd.has("a"))',
  "out := new Date().toISOString()", "out := (3).toLocaleString()", 'queueMicrotask(() => { out := "m" })',
  'let t = setInterval(() => { out := "t" }, 100); clearInterval(t)',
];
// the language's own rules a line still meets once its names are imported, and the line as their messages say to write it
const OWN = {
  4: [["AWAIT_IN_EXPRESSION", "UNCAUGHT_ACTION_FAILURE"], 'try { let r = await fetch("/a"); let t = await r.text(); out := t } catch (e) { out := "failed" }'],
  16: [["UNCAUGHT_ACTION_FAILURE"], 'try { let xs = await Promise.all([Promise.resolve(1)]); out := String(xs.length) } catch (e) { out := "failed" }'],
};
let unboundBefore = 0, unboundAfter = 0, acceptedBefore = 0, acceptedAfter = 0;
for (const [i, body] of LINES.entries()) {
  const n = i + 1, src = app(body), r = both(file(src));
  if (!r.agree) { check(`g${n}: both checkers agree`, false, show(r)); continue; }
  const unbound = r.crate.diagnostics.filter(d => d.code === "UNBOUND");
  if (!r.crate.diagnostics.length) acceptedBefore++;
  if (!unbound.length) { acceptedAfter += r.crate.diagnostics.length ? 0 : 1; check(`g${n}: ${body} — ${r.crate.diagnostics.length ? codes(r.crate).join(",") : "accepted"}, no UNBOUND`, !r.crate.diagnostics.length, show(r)); continue; }
  unboundBefore++;
  const printed = unbound.map(d => /`(import \{ \w+ \} from "@reactivescript\/std\/platform")`/.exec(d.message)?.[1]);
  if (!check(`g${n}: every UNBOUND prints the std import (${unbound.map(d => d.message.split(" ")[0]).join(", ")})`, printed.every(Boolean), show(r))) continue;
  const pasted = [...new Set(printed)].join("\n") + "\n" + src;
  const r2 = both(file(pasted));
  if (codes(r2.crate).includes("UNBOUND") || codes(r2.ref).includes("UNBOUND")) unboundAfter++;
  const own = OWN[n];
  const okCodes = (r2.crate.diagnostics.length === 0 && !own) || (own && JSON.stringify([...new Set(codes(r2.crate))].sort()) === JSON.stringify([...own[0]].sort()));
  check(`g${n}: pasted as printed → ${codes(r2.crate).join(",") || "accepted"}${own ? " (the language's own rule)" : ""}`, r2.agree && okCodes, show(r2));
  if (!own) { if (r2.agree && okCodes) acceptedAfter++; continue; }
  const r3 = both(file([...new Set(printed)].join("\n") + "\n" + app(own[1])));
  check(`g${n}: …written as those messages say, accepted`, r3.agree && !r3.crate.diagnostics.length, show(r3));
  if (r3.agree && !r3.crate.diagnostics.length) acceptedAfter++;
}
console.log(`the 30 handler lines: UNBOUND ${unboundBefore} → ${unboundAfter}; accepted as written ${acceptedBefore}, accepted with the printed imports (and the language's own fixes) ${acceptedAfter}`);
// 19 of 30 at e0161287 (the study counted 18: \`navigator\` is two lines, g03 and g24)
check("no line is UNBOUND once its printed imports are pasted, and every line is accepted", unboundAfter === 0 && unboundBefore === 19 && acceptedAfter === 30, [unboundBefore, unboundAfter, acceptedAfter]);

// what stays refused: the browser's own read where nothing reads it again, or where the server runs
const I = 'import { window, location, localStorage, crypto, URL, performance, Map, fetch } from "@reactivescript/std/platform"\n';
const refused = (name, code, src) => { const r = both(file(I + src)); check(`refused (${code}): ${name}`, r.agree && codes(r.crate).includes(code) && codes(r.ref).includes(code), show(r)); };
const accepted = (name, src) => { const f = file(I + src); const r = both(f); const ok = r.agree && !r.crate.diagnostics.length; check(`accepted: ${name}`, ok, show(r)); return ok ? f : null; };
refused("window's field in a view", "IO_IN_REACTIVE", "export default component App() {\n  <p>{window.innerWidth}</p>\n}\n");
refused("location's field in an equation", "IO_IN_REACTIVE", "export default component App() {\n  w = location.pathname\n  <p>{w}</p>\n}\n");
refused("window read as a source's first value (the server has none)", "IO_IN_REACTIVE", "export default component App() {\n  source w := window.innerWidth\n  <p>{w}</p>\n}\n");
refused("a storage read in a view", "IO_IN_REACTIVE", 'export default component App() {\n  <p>{localStorage.getItem("a")}</p>\n}\n');
refused("window in a fn (a fn is pure)", "IO_IN_FN", "fn width(): number => window.innerWidth\nexport default component App() {\n  source n := 0\n  <button onClick={() => { n := width() }}>{n}</button>\n}\n");
refused("location in a server fn's body", "CLIENT_IN_SERVER", 'server fn here(): string { return location.href }\nexport default component App() {\n  source s := ""\n  <button onClick={() => { let v = await here(); s := v }}>{s}</button>\n}\n');
refused("crypto.randomUUID() in a view", "IO_IN_REACTIVE", "export default component App() {\n  <p>{crypto.randomUUID()}</p>\n}\n");
refused("performance.now() in a view", "IO_IN_REACTIVE", "export default component App() {\n  <p>{performance.now()}</p>\n}\n");
refused("new URL(…) in an equation (no word says it only computes)", "IO_IN_REACTIVE", "export default component App(props: { href: string }) {\n  u = new URL(props.href)\n  <p>{u.pathname}</p>\n}\n");
refused("new Map() as a source's first value", "IO_IN_REACTIVE", "export default component App() {\n  source m := new Map()\n  <p>{m.size}</p>\n}\n");
refused("fetch in an equation, not awaited", "IO_IN_REACTIVE", 'export default component App() {\n  r = fetch("/a")\n  <p>{String(r)}</p>\n}\n');
accepted("window read in an effect's apply block, kept in a source", "export default component App() {\n  source w := 0\n  effect () { w := window.innerWidth }\n  <p>{w}</p>\n}\n");
{ const r = both(file('fn location(): string => "here"\nexport default component App() {\n  <p>{location()}</p>\n}\n')); check("accepted: a name the program binds is the program's (no std word for it)", r.agree && !r.crate.diagnostics.length, show(r)); }

// an app made of the accepted lines, run: each button writes what the platform answered
const runApp = `import { window, location, crypto, URL, URLSearchParams, encodeURIComponent, Map, Set, structuredClone, sessionStorage, FormData, fetch, Promise, performance } from "@reactivescript/std/platform"
export default component App() {
  source out := ""
  <div>
    <button class="w" onClick={() => { let w = window.innerWidth; out := String(w) }}>w</button>
    <button class="l" onClick={() => { out := location.pathname }}>l</button>
    <button class="u" onClick={() => { let u = new URL("https://a.b/c?x=1"); let p = new URLSearchParams(u.search); out := u.pathname + ":" + (p.get("x") ?? "") }}>u</button>
    <button class="e" onClick={() => { out := encodeURIComponent("a b") }}>e</button>
    <button class="m" onClick={() => { let m = new Map([["a", 1]]); let s = new Set([1, 1, 2]); out := String(m.size) + String(s.size) }}>m</button>
    <button class="c" onClick={() => { let x = structuredClone({ a: [1] }); out := JSON.stringify(x) }}>c</button>
    <button class="s" onClick={() => { sessionStorage.setItem("k", "v1"); out := sessionStorage.getItem("k") ?? "" }}>s</button>
    <button class="r" onClick={() => { out := String(len(crypto.randomUUID())) }}>r</button>
    <button class="f" onClick={() => { let fd = new FormData(); fd.append("a", "1"); out := String(fd.has("a")) }}>f</button>
    <button class="t" onClick={() => { out := String(performance.now() >= 0) }}>t</button>
    <button class="g" onClick={() => { try { let r = await fetch("data:text/plain,hi"); let t = await r.text(); let xs = await Promise.all([Promise.resolve(1)]); out := t + String(xs.length) } catch (e) { out := "failed" } }}>g</button>
    <p class="o">{out}</p>
  </div>
}
`;
const runFile = file(runApp);
{ const r = both(runFile); check("the app of the accepted lines: accepted by both checkers", r.agree && !r.crate.diagnostics.length, show(r)); }
const want = [["w", "800"], ["l", "/"], ["u", "/c:1"], ["e", "a%20b"], ["m", "12"], ["c", '{"a":[1]}'], ["s", "v1"], ["r", "36"], ["f", "true"], ["t", "true"], ["g", "hi1"]];
for (const production of [false, true]) {
  const h = new Runner(dir, path.basename(runFile), undefined, { production });
  const base = await h.serve(); const page = await h.open(base);
  await page.setViewportSize({ width: 800, height: 600 });
  const seen = [];
  for (const [b] of want) { await page.click(`.${b}`); await new Promise(res => setTimeout(res, 120)); seen.push(await h.text(page, ".o")); }
  check(`runs in Solid's ${production ? "production" : "development"} build: ${seen.join(" ")}`, want.every(([, v], i) => seen[i] === v) && !h.problems.length, { seen, problems: h.problems });
  await h.close();
}
{ const h = new Runner(dir, path.basename(runFile)); const r = await h.ssr("/"); check("…and is rendered on the server (the module loads where there is no window)", !r.error && /<button/.test(r.html), r.error?.message ?? r.html.slice(0, 200)); await h.close(); }

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
