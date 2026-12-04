// 06 AC-1n (2026-12-02, re-check 15's F-A): a closure a handler gives to what calls it later — a promise's `.then`, a JS
// fn's parameter declared `handler` — wrote a source when the call came back, and of two clicks the older answer showed,
// in both builds (r15's p03, p41). Each is refused by both checkers with one message, its printed form pasted as printed:
// accepted, and the last click shows in development and production. Beside them what stays accepted: a functional write
// in such a callback, a callback an effect's apply hands out (round A's rule, p38).
//   node compiler/test/callbacks.mjs
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ws, workspace, both, Runner } from "../../bench/harness.mjs";

const repo = path.join(path.dirname(fileURLToPath(import.meta.url)), "../..");
workspace();
const root = path.join(ws, "callbacks"); rmSync(root, { recursive: true, force: true }); mkdirSync(root, { recursive: true });
let pass = 0, fail = 0;
const check = (name, ok, got) => { ok ? pass++ : fail++; console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n    ${String(typeof got === "string" ? got : JSON.stringify(got)).slice(0, 900)}`}`); return !!ok; };
const sleep = ms => new Promise(res => setTimeout(res, ms));
const codes = r => r.diagnostics.map(d => d.code);
const show = r => `crate: ${codes(r.crate).join(",") || "accepted"} / ref: ${codes(r.ref).join(",") || "accepted"} — ${r.crate.diagnostics.map(d => d.message).join(" | ").slice(0, 600)}`;
const { TSCONFIG_TEXT } = await import("./pasted-cases.mjs");
const tsc = dir => { writeFileSync(path.join(dir, "tsconfig.json"), TSCONFIG_TEXT); const r = spawnSync(process.execPath, [path.join(repo, "tooling/rx-language-server/bin/tsc.js"), "-p", "."], { cwd: dir, encoding: "utf8", timeout: 300000 }); return { status: r.status, out: `${r.stdout}${r.stderr}` }; };
const API = {
  "api.js": `export const load = (v, ms) => new Promise((r) => setTimeout(() => r(v), ms))
export const after = (v, ms, cb) => { setTimeout(() => cb(v), ms) }
export const fail = (v, ms) => new Promise((_, no) => setTimeout(() => no(new Error(v)), ms))
`,
  "api.d.rx": `export fn load(v: string, ms: number): Promise<string>
export fn after(v: string, ms: number, cb: handler (v: string) => void): void
export fn fail(v: string, ms: number): Promise<string>
`,
};
const stage = (name, src) => {
  const dir = path.join(root, name); rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  cpSync(path.join(repo, "std/package.json"), path.join(dir, "node_modules/@reactivescript/std/package.json"));
  cpSync(path.join(repo, "std/src"), path.join(dir, "node_modules/@reactivescript/std/src"), { recursive: true });
  for (const [f, text] of Object.entries({ ...API, "main.rx": src })) writeFileSync(path.join(dir, f), text);
  return [dir, both(path.join(dir, "main.rx"))];
};
// ann answers in 300 ms, bob (clicked 30 ms later) in 20: the last click is bob's
const TWO = `(async () => { const b = document.querySelectorAll(".out button"); b[0].click(); await new Promise((r) => setTimeout(r, 30)); b[1].click() })()`;
async function run(dir, production) {
  const h = new Runner(dir, "main.rx", undefined, { production });
  try {
    const page = await h.open(await h.serve()); await sleep(300);
    await page.evaluate(TWO); await sleep(700);
    return { seen: (await Promise.race([h.text(page, ".out p"), sleep(3000).then(() => "<no answer in 3 s>")])).trim(), problems: [...h.problems] };
  } catch (e) { return { seen: `run threw: ${String(e.message ?? e).slice(0, 200)}`, problems: [...h.problems] }; }
  finally { await h.close().catch(() => {}); }
}
const app = (imports, a, b) => `${imports}export default component App() {
  source shown := "none"
  source log: string[] := []
  <div class="out">
    <button onClick={() => { ${a} }}>ann</button>
    <button onClick={() => { ${b} }}>bob</button>
    <p>{shown}{log.join(",")}</p>
  </div>
}
`;
const IMP = `import { load, after } from "./api.js"\n`;
const REFUSED = [
  ["then", "a promise's `.then` writes the panel (p03)", `load("ann", 300).then(r => { shown := r })`, `load("bob", 20).then(r => { shown := r })`],
  ["then-catch", "`.then(…).catch(…)`", `load("ann", 300).then(r => { shown := r }).catch(e => { shown := "failed" })`, `load("bob", 20).then(r => { shown := r }).catch(e => { shown := "failed" })`],
  ["handler-callback", "a JS fn's `handler` callback writes the panel (p41)", `after("ann", 300, v => { shown := v })`, `after("bob", 20, v => { shown := v })`],
];
for (const [name, what, a, b] of REFUSED) {
  const [, r] = stage(name, app(IMP, a, b));
  const msgs = r.crate.diagnostics.map(d => d.message);
  if (!check(`${name}: ${what} — LATE_CALLBACK_WRITE twice, both checkers, the same messages`, r.agree && codes(r.crate).join() === "LATE_CALLBACK_WRITE,LATE_CALLBACK_WRITE" && JSON.stringify(msgs) === JSON.stringify(r.ref.diagnostics.map(d => d.message)), show(r))) continue;
  // the printed form, pasted where the statement was (and the import it names, where it names one)
  const fix = msgs.map(m => /write `([^`]*)` in place of `([^`]*)`/.exec(m));
  if (!check(`${name}: each message prints the statement to write`, fix.every(Boolean), msgs)) continue;
  const imp = msgs.map(m => /\(with `(import [^`]*)`\)/.exec(m)?.[1]).find(Boolean);
  let src = app(IMP + (imp ? imp + "\n" : ""), a, b); for (const f of fix) src = src.replace(f[2], f[1]);
  const [dir, r2] = stage(`${name}-pasted`, src);
  if (!check(`${name}, pasted: accepted by both checkers`, r2.agree && !r2.crate.diagnostics.length && !r2.ref.diagnostics.length, show(r2))) continue;
  { const t = tsc(dir); check(`${name}, pasted: rx-tsc clean (the README's tsconfig)`, t.status === 0 && !/error/.test(t.out), t.out.slice(0, 600)); }
  for (const production of [false, true]) {
    const got = await run(dir, production);
    check(`${name}, pasted (${production ? "production" : "development"}): the last click shows`, got.seen === "bob" && !got.problems.length, got);
  }
}
// re-check 15 (C2): TWO_ASYNC_WRITERS printed a pattern (\`action loadShown(which: string) { … }\`); where the two actions
// differ only in literals the one action is printed whole, with each call — pasted as printed, the last click shows
{
  const src = `import { load } from "./api.js"
export default component App() {
  source shown := "none"
  action showUser() { try { let r = await load("ann", 300); shown := r } catch (e) { } }
  action showTeam() { try { let r = await load("bob", 20); shown := r } catch (e) { } }
  <div class="out">
    <button onClick={() => { showUser() }}>ann</button>
    <button onClick={() => { showTeam() }}>bob</button>
    <p>{shown}</p>
  </div>
}
`;
  const [, r] = stage("two-actions", src), m = r.crate.diagnostics[0]?.message ?? "";
  if (check("two-actions: TWO_ASYNC_WRITERS, both checkers, one message", r.agree && codes(r.crate).join() === "TWO_ASYNC_WRITERS" && m === r.ref.diagnostics[0]?.message, show(r))) {
    const x = /`(action [^`]*)` in place of the actions (\w+) and (\w+), and `([^`]*)` where `\w+\(\)` is called, `([^`]*)` where/.exec(m);
    if (check("two-actions: the one action printed whole, with each call", !!x, m)) {
      const lines = src.split("\n").filter(l => !l.includes(`action ${x[2]}()`) && !l.includes(`action ${x[3]}()`));
      lines.splice(3, 0, `  ${x[1]}`);
      const pasted = lines.join("\n").replace(`${x[2]}()`, x[4]).replace(`${x[3]}()`, x[5]);
      const [dir, r2] = stage("two-actions-pasted", pasted);
      if (check("two-actions, pasted: accepted by both checkers", r2.agree && !r2.crate.diagnostics.length && !r2.ref.diagnostics.length, show(r2) + "\n" + pasted)) {
        { const t = tsc(dir); check("two-actions, pasted: rx-tsc clean", t.status === 0 && !/error/.test(t.out), t.out.slice(0, 600)); }
        for (const production of [false, true]) { const got = await run(dir, production); check(`two-actions, pasted (${production ? "production" : "development"}): the last click shows`, got.seen === "bob" && !got.problems.length, got); }
      }
    }
  }
}
// Re-check 16 (F2, M1–M3): the same write through a call — a `.then` given a closure by its name, a callback that calls a
// closure, an action or a prop's function, a prop's function handed to a library — was accepted, and the older answer
// showed (q48, q51–q53, q55); a handler with no braces was not read at all. Each is refused now, and what each message
// prints is applied here as it is printed, message after message until both checkers accept: then rx-tsc is clean and
// the last click shows in both builds. The same for a `.finally` (M1: its steps are the `finally`, and a write before the
// `await` is `onFlush`'s), a `.catch` alone, AWAIT_THEN_CALL's actions (M2: a name each) and an action beside a handler
// (M3: TWO_ASYNC_WRITERS prints the one action whole).
const applyPrinted = (src, msgs, anchor) => {
  const put = line => { src = src.replace(anchor, `${line}\n  ${anchor}`); };
  for (const m of msgs) {
    let x;
    if ((x = /write `(action \w+\(\) \{[^`]*\})` beside the declarations of the block this is in \(the component's, or a `for`'s\), and `([^`]*)` in place of `([^`]*)`/.exec(m))) { src = src.replace(x[3], x[2]); put(x[1]); }
    else if ((x = /write `([^`]*)` in place of `([^`]*)`/.exec(m))) src = src.replace(x[2], x[1]);
    else if ((x = /`(action \w+(\([^`)]*\)) (\{[^`]*\}))` beside it, and `([^`]*)` where the closure is/.exec(m))) { src = src.replace(`${x[2]} => ${x[3]}`, x[4]); put(x[1]); }
    else if ((x = /in one action, which both call with what tells them apart: `(action [^`]*)` (?:in place of the actions? ([\w ]+?)|beside the declarations), and (.*)$/.exec(m))) {
      for (const n of (x[2] ?? "").split(" and ").filter(Boolean)) src = src.split("\n").filter(l => !l.includes(`action ${n}()`)).join("\n");
      for (const c of x[3].matchAll(/`([^`]*)` (?:where `(\w+\(\))` is called|in place of the handler's steps `([^`]*)`)/g)) src = src.replaceAll(c[2] ?? c[3], c[1]);
      put(x[1]);
    } else return null;
    for (const y of m.matchAll(/, and `(onFlush\([^`]*\))` in place of `([^`]*)`/g)) src = src.replace(y[2], y[1]);
    const imp = /\(with `(import [^`]*)`\)/.exec(m)?.[1]; if (imp && !src.includes(imp)) src = `${imp}\n${src}`;
  }
  return src;
};
const BOX = `export default component App() {
  source shown := "none"
  <div class="out">
    <Btn v="ann" ms={300} onDone={r => { shown := r }} />
    <Btn v="bob" ms={20} onDone={r => { shown := r }} />
    <p>{shown}</p>
  </div>
}
`;
const one = (decls, a, b) => `import { load, after, fail } from "./api.js"
export default component App() {
  source shown := "none"
${decls}  <div class="out">
    <button onClick={${a}}>ann</button>
    <button onClick={${b}}>bob</button>
    <p>{shown}</p>
  </div>
}
`;
const CTX = `export default component App() {
  source shown := "none"
  action put(v: string) { shown := v }
  provide panel = { put: put }
  <div class="out"><Btn v="ann" ms={300} /><Btn v="bob" ms={20} /><p>{shown}</p></div>
}
`;
// [name, what, source, the line a printed declaration goes above, the codes of each round, the text at the end]
const THROUGH = [
  ["then-named", "`.then(done)`, a closure that writes given by its name (q48)", one("", `() => { let done = (r: string) => { shown := r }; load("ann", 300).then(done) }`, `() => { let done = (r: string) => { shown := r }; load("bob", 20).then(done) }`), `<div class="out">`, ["LATE_CALLBACK_WRITE,LATE_CALLBACK_WRITE"]],
  ["then-local-call", "a `.then` callback calls a closure of the handler that writes (q53)", one("", `() => { let put = (r: string) => { shown := r }; load("ann", 300).then(r => put(r)) }`, `() => { let put = (r: string) => { shown := r }; load("bob", 20).then(r => put(r)) }`), `<div class="out">`, ["LATE_CALLBACK_WRITE,LATE_CALLBACK_WRITE"]],
  ["then-action", "a `.then` callback calls an action that writes (q52): an action each, then the one action", one(`  action set(r: string) { shown := r }\n`, `() => { load("ann", 300).then(r => set(r)) }`, `() => { load("bob", 20).then(r => set(r)) }`), `<div class="out">`, ["LATE_CALLBACK_WRITE,LATE_CALLBACK_WRITE", "TWO_ASYNC_WRITERS"]],
  ["then-action-name", "`.then(set)`, an action given by its name, in a handler with no braces", one(`  action set(r: string) { shown := r }\n`, `() => load("ann", 300).then(set)`, `() => load("bob", 20).then(set)`), `<div class="out">`, ["LATE_CALLBACK_WRITE,LATE_CALLBACK_WRITE", "TWO_ASYNC_WRITERS"]],
  ["bare-then", "a handler with no braces whose `.then` writes", one("", `() => load("ann", 300).then(r => { shown := r })`, `() => load("bob", 20).then(r => { shown := r })`), `<div class="out">`, ["LATE_CALLBACK_WRITE,LATE_CALLBACK_WRITE"]],
  ["then-prop", "a child's `.then` callback calls a prop's function (q51)", `import { load } from "./api.js"
component Btn(props: { v: string; ms: number; onDone: (r: string) => void }) {
  <button onClick={() => { load(props.v, props.ms).then(r => props.onDone(r)) }}>{props.v}</button>
}
${BOX}`, `<button onClick`, ["LATE_CALLBACK_WRITE"]],
  ["handler-prop", "a prop's function handed to a library's `handler` parameter (q55)", `import { after } from "./api.js"
component Btn(props: { v: string; ms: number; onDone: (r: string) => void }) {
  <button onClick={() => { after(props.v, props.ms, props.onDone) }}>{props.v}</button>
}
${BOX}`, `<button onClick`, ["LATE_CALLBACK_WRITE"]],
  ["catch-only", "a `.catch` alone writes (q54)", one("", `() => { fail("ann", 300).catch(e => { shown := "ann" }) }`, `() => { fail("bob", 20).catch(e => { shown := "bob" }) }`), `<div class="out">`, ["LATE_CALLBACK_WRITE,LATE_CALLBACK_WRITE"]],
  ["await-then-call", "M2: two handlers that await and call an action — a name each, then the one action (q61)", one(`  action put(v: string) { shown := v }\n`, `() => { try { let r = await load("ann", 300); put(r) } catch (e) { } }`, `() => { try { let r = await load("bob", 20); put(r) } catch (e) { } }`), `<div class="out">`, ["AWAIT_THEN_CALL,AWAIT_THEN_CALL", "TWO_ASYNC_WRITERS"]],
  ["action-and-handler", "M3: an action and a handler write after their `await` (q63)", one(`  action showA() { try { let r = await load("ann", 300); shown := r } catch (e) { } }\n`, `() => showA()`, `() => { try { let r = await load("bob", 20); shown := r } catch (e) { } }`), `<div class="out">`, ["TWO_ASYNC_WRITERS"]],
  // Round G (re-check 17's F2): a writer reached through a record's field — a context's value, a prop that is a record,
  // the component's own record, a context's field handed to a library — was accepted, and the older answer showed
  ["then-context-field", "`p.put(r)`, a field of a context's value (r17 c02)", `import { load } from "./api.js"
context panel: { put: (v: string) => void }
component Btn(props: { v: string; ms: number }) {
  p = use panel
  <button onClick={() => { load(props.v, props.ms).then(r => p.put(r)) }}>{props.v}</button>
}
${CTX}`, `<button onClick`, ["LATE_CALLBACK_WRITE"]],
  ["then-context-destructured", "`{ put } = use panel`, then `put(r)` (r17 c02e)", `import { load } from "./api.js"
context panel: { put: (v: string) => void }
component Btn(props: { v: string; ms: number }) {
  { put } = use panel
  <button onClick={() => { load(props.v, props.ms).then(r => put(r)) }}>{props.v}</button>
}
${CTX}`, `<button onClick`, ["LATE_CALLBACK_WRITE"]],
  ["then-prop-record", "`props.api.put(r)`, a prop that is a record of functions (r17 c02d)", `import { load } from "./api.js"
type Api = { put: (v: string) => void }
component Btn(props: { v: string; ms: number; api: Api }) {
  <button onClick={() => { load(props.v, props.ms).then(r => props.api.put(r)) }}>{props.v}</button>
}
export default component App() {
  source shown := "none"
  action put(v: string) { shown := v }
  api = { put: put }
  <div class="out"><Btn v="ann" ms={300} api={api} /><Btn v="bob" ms={20} api={api} /><p>{shown}</p></div>
}
`, `<button onClick`, ["LATE_CALLBACK_WRITE"]],
  ["then-own-record", "`api.put(r)`, the component's own record of actions (r17 c02f): an action each (two families, ordered by AC-1l (c))", one(`  action put(v: string) { shown := v }\n  api = { put: put }\n`, `() => { load("ann", 300).then(r => api.put(r)) }`, `() => { load("bob", 20).then(r => api.put(r)) }`), `<div class="out">`, ["LATE_CALLBACK_WRITE,LATE_CALLBACK_WRITE"]],
  ["handler-context-field", "a context's field handed to a library's `handler` parameter, `after(v, ms, p.put)` (r17 c02c)", `import { after } from "./api.js"
context panel: { put: (v: string) => void }
component Btn(props: { v: string; ms: number }) {
  p = use panel
  <button onClick={() => { after(props.v, props.ms, p.put) }}>{props.v}</button>
}
${CTX}`, `<button onClick`, ["LATE_CALLBACK_WRITE"]],
  ["await-context-field", "a handler that awaits, then calls a context's field: AWAIT_THEN_CALL, its steps printed as an action", `import { load } from "./api.js"
context panel: { put: (v: string) => void }
component Btn(props: { v: string; ms: number }) {
  p = use panel
  <button onClick={() => { try { let r = await load(props.v, props.ms); p.put(r) } catch (e) { } }}>{props.v}</button>
}
${CTX}`, `<button onClick`, ["AWAIT_THEN_CALL"]],
];
for (const [name, what, src0, anchor, rounds] of THROUGH) {
  if (process.argv[2] && !name.includes(process.argv[2])) continue;
  let src = src0, dir, r, ok = true;
  for (let i = 0; ok && i <= rounds.length; i++) {
    [dir, r] = stage(`${name}-${i}`, src);
    const same = r.agree && JSON.stringify(r.crate.diagnostics.map(d => d.message)) === JSON.stringify(r.ref.diagnostics.map(d => d.message));
    if (i === rounds.length) { ok = check(`${name}: ${what} — every printed edit pasted: accepted by both checkers`, same && !r.crate.diagnostics.length, show(r) + "\n" + src); break; }
    ok = check(`${name}, round ${i + 1}: ${rounds[i]}, both checkers, the same messages`, same && codes(r.crate).join() === rounds[i], show(r));
    if (!ok) break;
    const next = applyPrinted(src, r.crate.diagnostics.map(d => d.message), anchor);
    ok = check(`${name}, round ${i + 1}: each message prints what to write`, next !== null && next !== src, r.crate.diagnostics.map(d => d.message));
    src = next;
  }
  if (!ok) continue;
  { const t = tsc(dir); check(`${name}, pasted: rx-tsc clean`, t.status === 0 && !/error/.test(t.out), t.out.slice(0, 600)); }
  for (const production of [false, true]) {
    const got = await run(dir, production);
    check(`${name}, pasted (${production ? "production" : "development"}): the last click shows`, got.seen === "bob" && !got.problems.length, got);
  }
}
// M1: `.then(…).finally(…)` with a flag set before it — the `finally` keeps its steps, the flag is `onFlush`'s
{
  const src = `import { load } from "./api.js"
export default component App() {
  source busy := false
  source shown := "none"
  <div class="out">
    <button onClick={() => { busy := true; load("ann", 300).then(r => { shown := r }).finally(() => { busy := false }) }}>go</button>
    <p>{busy ? "busy" : "idle"} {shown}</p>
  </div>
}
`;
  const [, r] = stage("finally", src), msgs = r.crate.diagnostics.map(d => d.message);
  if (check("finally: LATE_CALLBACK_WRITE once, both checkers, the same message", r.agree && codes(r.crate).join() === "LATE_CALLBACK_WRITE" && msgs[0] === r.ref.diagnostics[0]?.message, show(r))) {
    const pasted = applyPrinted(src, msgs, `<div class="out">`);
    check("finally: the printed form keeps the `finally`'s steps and gives the flag to `onFlush`", /finally \{ busy := false \}/.test(pasted ?? "") && /onFlush\(\(\) => \{ busy := true \}\)/.test(pasted ?? ""), msgs[0]);
    const [dir, r2] = stage("finally-pasted", pasted ?? src);
    if (check("finally, pasted: accepted by both checkers", r2.agree && !r2.crate.diagnostics.length && !r2.ref.diagnostics.length, show(r2) + "\n" + pasted)) {
      { const t = tsc(dir); check("finally, pasted: rx-tsc clean", t.status === 0 && !/error/.test(t.out), t.out.slice(0, 600)); }
      for (const production of [false, true]) {
        const h = new Runner(dir, "main.rx", undefined, { production });
        try {
          const page = await h.open(await h.serve()); await sleep(300);
          await page.evaluate(`document.querySelector(".out button").click()`); await sleep(100);
          const during = (await h.text(page, ".out p")).trim(); await sleep(600);
          const end = (await h.text(page, ".out p")).trim();
          check(`finally, pasted (${production ? "production" : "development"}): busy while it waits, then idle with the answer`, during === "busy none" && end === "idle ann" && !h.problems.length, { during, end, problems: h.problems });
        } catch (e) { check(`finally, pasted (${production ? "production" : "development"})`, false, String(e.message ?? e)); }
        finally { await h.close().catch(() => {}); }
      }
    }
  }
}
// M5 (re-check 16): `pending? x` of a source that asks nothing, written only after an `await`, with no `affects x`: it
// stayed false and nothing said so (q66, q67). Advice now (PENDING_NEVER), with the statement to write; pasted as the
// first statement of the action it names, the flag is true while the action runs, in both builds. Not advised: with
// `affects`, and where the action writes the source before its `await` (a held write is pending).
{
  const prog = body => `import { load } from "./api.js"
export default component App() {
  source title := "old"
  action rename(v: string) { ${body} }
  <div class="out">
    <button onClick={() => rename("new")}>go</button>
    <p>{title}{pending? title ? " (saving)" : ""}</p>
  </div>
}
`;
  const adv = x => (x.advice ?? []).filter(d => d.code === "PENDING_NEVER");
  const src = prog(`try { let r = await load(v, 300); title := r } catch (e) { }`);
  const [, r] = stage("pending-never", src);
  if (check("pending-never: accepted, PENDING_NEVER advised by both checkers with the same message", r.agree && !r.crate.diagnostics.length && !r.ref.diagnostics.length && adv(r.crate).length === 1 && adv(r.ref).length === 1 && adv(r.crate)[0].message === adv(r.ref)[0].message, show(r) + JSON.stringify([adv(r.crate), adv(r.ref)]))) {
    const m = /write `(affects \w+)` as the first statement of `action (\w+)` \(line (\d+)\)/.exec(adv(r.crate)[0].message);
    if (check("pending-never: the advice prints the statement and names the action and its line", !!m && m[2] === "rename" && src.split("\n")[Number(m?.[3]) - 1]?.includes("action rename"), adv(r.crate)[0].message)) {
      const [dir, r2] = stage("pending-never-pasted", src.replace("action rename(v: string) { ", `action rename(v: string) { ${m[1]}; `));
      if (check("pending-never, pasted: accepted by both checkers, nothing advised", r2.agree && !r2.crate.diagnostics.length && !r2.ref.diagnostics.length && !adv(r2.crate).length && !adv(r2.ref).length, show(r2))) {
        { const t = tsc(dir); check("pending-never, pasted: rx-tsc clean", t.status === 0 && !/error/.test(t.out), t.out.slice(0, 600)); }
        for (const production of [false, true]) {
          const h = new Runner(dir, "main.rx", undefined, { production });
          try {
            const page = await h.open(await h.serve()); await sleep(300);
            await page.evaluate(`document.querySelector(".out button").click()`); await sleep(100);
            const during = (await h.text(page, ".out p")).trim(); await sleep(600);
            const end = (await h.text(page, ".out p")).trim();
            check(`pending-never, pasted (${production ? "production" : "development"}): pending while the action runs, then the answer`, during === "old (saving)" && end === "new" && !h.problems.length, { during, end, problems: h.problems });
          } catch (e) { check(`pending-never, pasted (${production ? "production" : "development"})`, false, String(e.message ?? e)); }
          finally { await h.close().catch(() => {}); }
        }
      }
    }
  }
  for (const [name, body] of [["pending-held", `title := v; try { let r = await load(v, 300) } catch (e) { }`], ["pending-affects", `affects title; try { let r = await load(v, 300); title := r } catch (e) { }`]]) {
    const [, r3] = stage(name, prog(body));
    check(`${name}: accepted by both checkers, PENDING_NEVER not advised`, r3.agree && !r3.crate.diagnostics.length && !r3.ref.diagnostics.length && !adv(r3.crate).length && !adv(r3.ref).length, show(r3) + JSON.stringify([adv(r3.crate), adv(r3.ref)]));
  }
}
// what stays accepted
const KEPT = [
  ["then-functional", "a `.then` that appends functionally: both land", `load("ann", 300).then(r => { log := v => [...v, r] })`, `load("bob", 20).then(r => { log := v => [...v, r] })`, "nonebob,ann"],
];
for (const [name, what, a, b, want] of KEPT) {
  const [dir, r] = stage(name, app(IMP, a, b));
  if (!check(`${name}: ${what} — accepted by both checkers`, r.agree && !r.crate.diagnostics.length && !r.ref.diagnostics.length, show(r))) continue;
  for (const production of [false, true]) { const got = await run(dir, production); check(`${name} (${production ? "production" : "development"}): ends on ${JSON.stringify(want)}`, got.seen === want && !got.problems.length, got); }
}
{ const [, r] = stage("effect-then", `import { load } from "./api.js"
export default component App() {
  source q := "a"
  source shown := "none"
  effect (q) { load($0, 10).then(r => { shown := r }) }
  <div class="out"><button onClick={() => { q := "b" }}>b</button><p>{shown}</p></div>
}
`); check("effect-then: a callback an effect's apply hands out (p38) — accepted by both checkers", r.agree && !r.crate.diagnostics.length && !r.ref.diagnostics.length, show(r)); }
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
