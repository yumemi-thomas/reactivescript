import { runCompiler } from "../../tooling/rx-language-server/src/rxc-process.js";
import { installedFixture } from "../installed-fixture.ts";
// G7 (R-f-6) control: what REJECTION_DROPPED refuses is a real unhandled rejection at run time. Each dropped program is
// one the checker accepted before the rejection was carried through aliases, conditionals, handler returns and bound
// locals — and then through every path after a local's `let` (a use that only passes it on, a branch that skips the
// await, an early `return`, a shadowing `let`) and through a call that answers the action (`onClick={pick(true)}`);
// the checker must refuse it now, and — compiled anyway — a click that rejects must surface as Node's `unhandledRejection`, or be reported as an answer its body never took (AC-1o), since an action that declares `rejects(…)` hands its failure to the caller's promise alone. The
// handled programs await the same call in `try { … } catch (e) { … }`: accepted, and the failure lands in the catch.
// Later rows (Astra re-review 2–4): a `&&` that drops its left promise or answers its right one, `||` that answers it, and a
// component prop the component calls where the answer is dropped (directly, in a closure, as a statement, through a
// wrapper); then (review 5) the prop reached through a spread onto a component or an element (a later field overriding
// it), a destructuring's rest, `q = props`, `props[key]`, `.bind`/`.call`, a sibling branch's shadowing `let`, and a
// literal left side that surely runs `p` (handled). Review 6: a prop's field as a path (`props.h.click`, `props.h[k]`, a
// wrapper's `h={props.h}` or `h={{ click: props.click }}`), records from a local fn, another module or an imported fn
// (by printed value), overrides inside the record, a handler given after a spread of the props (`on*!onClick`, accepted),
// and closure parameters that shadow the action (accepted, no save starts). Each program is checked by both checkers, ref/ and the crate's rxc (RXC, else compiler/target/release/rxc, which
// must be built from this tree). Last, the modules of S-action-5 printed by each printer and installed as a compiled package
// (node_modules/@demo/moved/dist): catching the package's Declined covers place, the alias and the factory's result, and an
// unrelated local Declined covers none of them — for every printer × checker pair.
// node --experimental-strip-types --conditions=browser --conditions=development ref/compile/rejection-control.ts
import { fileURLToPath, pathToFileURL } from "node:url";
import { mkdirSync, writeFileSync } from "node:fs";
import { parseScenario, moduleSet } from "../src/scenario.ts";
import { checkModules } from "../src/check.ts";
import { loadModules } from "../src/modules.ts";
import { printSignature } from "../src/signature.ts";
import { createApp, flush } from "./rt.ts";
import { build } from "./lowered.ts";
import { resetErrorHalt } from "@solidjs/signals";

const unhandled: unknown[] = [];
process.on("unhandledRejection", e => { unhandled.push(e); });
const settle = async () => { for (let i = 0; i < 3; i++) { await new Promise(r => setTimeout(r, 0)); flush(); } };
const outDir = fileURLToPath(new URL("./.out/rejection-control/", import.meta.url)); mkdirSync(outDir, { recursive: true });

const rxc = process.env.RXC ?? fileURLToPath(new URL("../../compiler/target/release/rxc", import.meta.url));
/** The crate's verdict on in-memory files: its diagnostics' codes (lines too), and each module's printed signature. */
const conform = (entry: string, files: Record<string, string>) => {
  const [r] = JSON.parse(runCompiler(rxc, ["conform"], { input: JSON.stringify([{ id: 0, entry, files }]), maxBuffer: 1 << 28, env: { ...process.env, RX_NO_CACHE: "1" } }));
  if (r.error || r.panic) throw new Error(`rxc: ${r.error ?? r.panic}`);
  return r as { diags: { code: string; line: number }[]; sigs: Record<string, string> };
};
// R-f-6a (2026-12-16): handled programs the checker refuses for how they are written — a function that answers a rejecting
// action, a name or a source that holds one. They still run as their row says: compiled anyway, the failure lands in the catch.
const FORM = new Set(["a fn's result awaited in try", "alias awaited in try", "an updater of another field stores save there", "a write at index 1 leaves h.click",
  "a write at a named key leaves h.click", "the written h.click is awaited in try"]);
const pre = (prefix: string) => `${prefix}\nexport default component App() {`;
const head = `export default component App() {
  source status := ""
  action save() rejects(Error) { let r = await fetch("save"); status := r }`;
// [title, declarations and view, dropped?, what comes before the component]
const cases: [string, string, boolean, string?][] = [
  ["await another request first", ` action go() { let p = save(); try { await fetch("other"); await p } catch (e) { status := "failed" } }\n <button onClick={go}>{status}</button>`, true],
  ["conditional alias discards the promise", ` action go() { let p = save(); let q = status == "" ? 1 : p; try { await q } catch (e) { status := "failed" } }\n <button onClick={go}>{status}</button>`, true],
  ["short-circuit alias skips the promise", ` action go() { let p = save(); let q = (status != "") && p; try { await q } catch (e) { status := "failed" } }\n <button onClick={go}>{status}</button>`, true],
  ["a wait that cannot fail comes first", ` action go() { let p = save(); let z = await fetch("other") catch (e) => ""; try { await p } catch (e) { status := "failed" + z } }\n <button onClick={go}>{status}</button>`, false],
  ["a wait that is caught comes first", ` action go() { let p = save(); try { await fetch("other") } catch (e) { log("other") }; try { await p } catch (e) { status := "failed" } }\n <button onClick={go}>{status}</button>`, false],
  ["a wait whose catch can fail comes first", ` action go() { let p = save(); try { let z = await fetch("other") catch (e) => throw(e); await p } catch (e) { status := "failed" } }\n <button onClick={go}>{status}</button>`, true],
  ["both alternatives await the promise", ` action go() { let p = save(); try { await (status == "" ? p : p) } catch (e) { status := "failed" } }\n <button onClick={go}>{status}</button>`, false],
  ["bind another answer first", ` action go() { let p = save(); try { let z = await fetch("other"); await p } catch (e) {} }\n <button onClick={go}>{status}</button>`, true],
  ["handle the promise before the next request", ` action go() { let p = save(); try { await p; await fetch("other") } catch (e) { status := "failed" } }\n <button onClick={go}>{status}</button>`, false],
  ["alias as the handler", `  alias = save\n  <button onClick={alias}>{status}</button>`, true],
  ["block body returns it", `  <button onClick={() => { return save() }}>{status}</button>`, true],
  ["conditional result", `  <button onClick={() => true ? save() : save()}>{status}</button>`, true],
  ["alias called as a statement", `  alias = save\n  <button onClick={() => { alias() }}>{status}</button>`, true],
  ["bound to a local never used", `  action go() { let p = save(); status := "sent" }\n  <button onClick={go}>{status}</button>`, true],
  ["local only passed on", `  fn keep(x) => 1\n  action go() { let p = save(); let n = keep(p); status := "sent" }\n  <button onClick={go}>{status}</button>`, true],
  ["local awaited on one branch", `  action go() { let p = save(); if (status != "") { try { await p } catch (e) { status := "failed" } } }\n  <button onClick={go}>{status}</button>`, true],
  ["early return before the await", `  action go() { let p = save(); if (status == "") { return }; try { await p } catch (e) { status := "failed" } }\n  <button onClick={go}>{status}</button>`, true],
  ["shadowed on the branch taken", `  action go() { let p = save(); if (status == "") { let p = 1; status := \`\${p}\` } else { try { await p } catch (e) {} } }\n  <button onClick={go}>{status}</button>`, true],
  ["a fn's result as the handler", `  action other() { status := "other" }\n  fn pick(b: boolean) => b ? save : other\n  <button onClick={pick(true)}>{status}</button>`, true],
  ["local awaited on every branch", `  action go() { let p = save(); try { if (status == "") { await p } else { await p } } catch (e) { status := "failed" } }\n  <button onClick={go}>{status}</button>`, false],
  ["local awaited after a write", `  action go() { let p = save(); status := "busy"; try { await p } catch (e) { status := "failed" } }\n  <button onClick={go}>{status}</button>`, false],
  ["a fn's result awaited in try", `  action other() { status := "other" }\n  fn pick(b: boolean) => b ? save : other\n  action go() { try { await pick(true)() } catch (e) { status := "failed" } }\n  <button onClick={go}>{status}</button>`, false],
  ["alias awaited in try", `  alias = save\n  action go() { try { await alias() } catch (e) { status := "failed" } }\n  <button onClick={go}>{status}</button>`, false],
  ["conditional awaited in try", `  action go() { try { await (status == "" ? save() : save()) } catch (e) { status := "failed" } }\n  <button onClick={go}>{status}</button>`, false],
  // Astra re-review 2: a `&&` answers its right side; its left promise is dropped where it stands
  ["`await (save() && 1)` drops save's promise", `  action go() { await (save() && 1) }\n  <button onClick={go}>{status}</button>`, true],
  ["`return save() && 1` drops save's promise", `  action go() rejects(Error) { return save() && 1 }\n  action top() { try { await go() } catch (e) { status := "failed" } }\n  <button onClick={top}>{status}</button>`, true],
  ["a handler answering `save() && 1`", `  <button onClick={() => save() && 1}>{status}</button>`, true],
  ["`await (true && save())` in try", `  action go() { try { await (true && save()) } catch (e) { status := "failed" } }\n  <button onClick={go}>{status}</button>`, false],
  ["`await (false || save())` in try", `  action go() { try { await (false || save()) } catch (e) { status := "failed" } }\n  <button onClick={go}>{status}</button>`, false],
  ["`return false || save()` handed on", `  action go() rejects(Error) { return false || save() }\n  action top() { try { await go() } catch (e) { status := "failed" } }\n  <button onClick={top}>{status}</button>`, false],
  // Astra re-review 3: a component prop the component calls where what it answers is dropped
  ["a prop as the component's handler", `  <Button click={save} />`, true, `component Button(props: { click: () => void }) { <button onClick={props.click}>save</button> }`],
  ["a prop called in the component's handler closure", `  <Button click={save} />`, true, `component Button(props: { click: () => void }) { <button onClick={() => props.click()}>save</button> }`],
  ["a prop called as a statement", `  alias = save\n  <Button onSave={alias} />`, true, `component Button(props: { onSave: () => void }) { <button onClick={() => { props.onSave() }}>save</button> }`],
  ["a prop given on by a wrapper", `  <Wrap go={save} />`, true, `component Button(props: { click: () => void }) { <button onClick={props.click}>save</button> }\ncomponent Wrap(props: { go: () => void }) { <Button click={props.go} /> }`],
  ["a prop called from the component's own action", `  <Button click={save} />`, true, `component Button(props: { click: () => void }) { action run() { props.click() }\n  <button onClick={run}>save</button> }`],
  ["a catching action given to the wrapper", `  action safe() { try { await save() } catch (e) { status := "failed" } }\n  <Wrap go={safe} />\n  <p>{status}</p>`, false, `component Button(props: { click: () => void }) { <button onClick={props.click}>save</button> }\ncomponent Wrap(props: { go: () => void }) { <Button click={props.go} /> }`],
  ["a component that awaits its prop in try", `  <Button click={save} />\n  <p>{status}</p>`, false, `component Button(props: { click: () => void }) { source shown := ""\n  action run() { try { await props.click() } catch (e) { shown := "failed" } }\n  <button onClick={run}>{shown}</button> }`],
  // Review 5: props reached through a spread, another name, a computed key or `.bind`, and lexical shadowing in a handler
  ["a wrapper spreads its props onto Button", `  <Wrap click={save} />`, true, `component Button(props: { click: () => void }) { <button onClick={props.click}>save</button> }\ncomponent Wrap(props: { click: () => void }) { <Button {...props} /> }`],
  ["a wrapper's spread is overridden by a catching action", `  <Wrap click={save} />`, false, `component Button(props: { click: () => void }) { <button onClick={props.click}>save</button> }\ncomponent Wrap(props: { click: () => void }) { source shown := ""\n  action ok() { try { await props.click() } catch (e) { shown := "failed" } }\n  <Button {...props} click={ok} />\n  <p>{shown}</p> }`],
  ["a wrapper's spread overrides an earlier click", `  <Wrap click={save} />`, true, `component Button(props: { click: () => void }) { <button onClick={props.click}>save</button> }\ncomponent Wrap(props: { click: () => void }) { source shown := ""\n  action ok() { try { await props.click() } catch (e) { shown := "failed" } }\n  <Button click={ok} {...props} />\n  <p>{shown}</p> }`],
  ["a wrapper spreads its props onto a component that awaits in try", `  <Wrap click={save} />\n  <p>{status}</p>`, false, `component Button(props: { click: () => void }) { source shown := ""\n  action run() { try { await props.click() } catch (e) { shown := "failed" } }\n  <button onClick={run}>{shown}</button> }\ncomponent Wrap(props: { click: () => void }) { <Button {...props} /> }`],
  ["a wrapper gives on q.click, q = props", `  <Wrap click={save} />`, true, `component Button(props: { click: () => void }) { <button onClick={props.click}>save</button> }\ncomponent Wrap(props: { click: () => void }) { q = props\n  <Button click={q.click} /> }`],
  ["a component's handler is q.click, q = props", `  <Button click={save} />`, true, `component Button(props: { click: () => void }) { q = props\n  <button onClick={q.click}>save</button> }`],
  ["an object literal spread onto Button", `  <Button {...{ click: save }} />`, true, `component Button(props: { click: () => void }) { <button onClick={props.click}>save</button> }`],
  ["props[key], key = \"click\"", `  <Button click={save} />`, true, `component Button(props: { click: () => void }) { key = "click"\n  <button onClick={props[key]}>save</button> }`],
  ["save.bind(null) as the handler", `  <button onClick={save.bind(null)}>{status}</button>`, true],
  ["save.bind(null) given to Button", `  <Button click={save.bind(null)} />`, true, `component Button(props: { click: () => void }) { <button onClick={props.click}>save</button> }`],
  ["a handler returns a local the else branch shadows", `  <button onClick={() => { let cb = save; if (true) { return cb() } else { let cb = 1 } }}>{status}</button>`, true],
  ["a local awaited through `true && p` in try", `  action go() { let p = save(); try { await (true && p) } catch (e) { status := "failed" } }\n  <button onClick={go}>{status}</button>`, false],
  ["a local handed on through `false || p`", `  action go() rejects(Error) { let p = save(); return false || p }\n  action top() { try { await go() } catch (e) { status := "failed" } }\n  <button onClick={top}>{status}</button>`, false],
  ["a local awaited through `status == \"\" || p` (may skip it)", `  action go() { let p = save(); try { await (status == "" || p) } catch (e) { status := "failed" } }\n  <button onClick={go}>{status}</button>`, true],
  ["Button spreads its props onto <button>", `  <Button onClick={save} />`, true, `component Button(props: { onClick: () => void }) { <button {...props}>save</button> }`],
  ["an object literal spread onto <button>", `  <button {...{ onClick: save }}>{status}</button>`, true],
  ["a spread onto <button> overridden by a catching handler", `  action safe() { try { await save() } catch (e) { status := "failed" } }\n  <button {...{ onClick: save }} onClick={safe}>{status}</button>`, false],
  ["a destructuring's rest spread onto <button>", `  <Button onClick={save} label="x" />`, true, `component Button(props: { onClick: () => void; label: string }) { { label, ...rest } = props\n  <button {...rest}>{label}</button> }`],
  ["a destructuring's rest that omits the prop", `  <Button click={save} label="x" />\n  <button onClick={() => {}}>{status}</button>`, false, `component Button(props: { click: () => void; label: string }) { source shown := ""\n  { click, ...rest } = props\n  action run() { try { await click() } catch (e) { shown := "failed" } }\n  <button onClick={run}>{shown}</button>\n  <span {...rest}>{rest.label}</span> }`],
  ["a destructured prop as the handler", `  <Button click={save} />`, true, `component Button(props: { click: () => void }) { { click } = props\n  <button onClick={click}>save</button> }`],
  ["save.call(null) as a statement", `  <button onClick={() => { save.call(null) }}>{status}</button>`, true],
  ["props[k], a key the checker cannot read", `  <Button click={save} k="click" />`, true, `component Button(props: { click: () => void, k: string }) { <button onClick={props[props.k]}>save</button> }`],
  // Review 6: nested prop paths, records from another module or a fn's result, overrides, and pattern drops with exceptions
  ["props.h.click given h={{ click: save }}", `  <Button h={{ click: save }} />`, true, `component Button(props: { h: { click: () => void } }) { <button onClick={props.h.click}>save</button> }`],
  ["props.h.click given h={{ click: safe, other: save }}", `  action safe() { try { await save() } catch (e) { status := "failed" } }\n  <Button h={{ click: safe, other: save }} />\n  <p>{status}</p>`, false, `component Button(props: { h: { click: () => void; other: () => void } }) { <button onClick={props.h.click}>save</button> }`],
  ["a wrapper gives on h={props.h}", `  <Wrap h={{ click: save }} />`, true, `component Button(props: { h: { click: () => void } }) { <button onClick={props.h.click}>save</button> }\ncomponent Wrap(props: { h: { click: () => void } }) { <Button h={props.h} /> }`],
  ["a wrapper spreads props whose h Button calls into", `  <Wrap h={{ click: save }} />`, true, `component Button(props: { h: { click: () => void } }) { <button onClick={props.h.click}>save</button> }\ncomponent Wrap(props: { h: { click: () => void } }) { <Button {...props} /> }`],
  ["a wrapper builds h from its own click", `  <Wrap click={save} />`, true, `component Button(props: { h: { click: () => void } }) { <button onClick={props.h.click}>save</button> }\ncomponent Wrap(props: { click: () => void }) { <Button h={{ click: props.click }} /> }`],
  ["h's click overridden by a later spread", `  action safe() { try { await save() } catch (e) { status := "failed" } }\n  <Button h={{ click: save, ...{ click: safe } }} />\n  <p>{status}</p>`, false, `component Button(props: { h: { click: () => void } }) { <button onClick={props.h.click}>save</button> }`],
  ["h's click given after a spread that holds a catching one", `  action safe() { try { await save() } catch (e) { status := "failed" } }\n  <Button h={{ ...{ click: safe }, click: save }} />\n  <p>{status}</p>`, true, `component Button(props: { h: { click: () => void } }) { <button onClick={props.h.click}>save</button> }`],
  ["props.h[props.k], a key the checker cannot read", `  <Button h={{ click: save }} k="click" />`, true, `component Button(props: { h: { click: () => void }; k: string }) { <button onClick={props.h[props.k]}>save</button> }`],
  ["props.h spread onto <button>", `  <Button h={{ onClick: save }} />`, true, `component Button(props: { h: { onClick: () => void } }) { <button {...props.h}>save</button> }`],
  ["h = props.h, then h.click", `  <Button h={{ click: save }} />`, true, `component Button(props: { h: { click: () => void } }) { h = props.h\n  <button onClick={h.click}>save</button> }`],
  ["a record built by a fn, spread onto Button", `  fn make() => ({ click: save })\n  <Button {...make()} />`, true, `component Button(props: { click: () => void }) { <button onClick={props.click}>save</button> }`],
  ["a record built by a fn, as h", `  fn make() => ({ click: save })\n  <Button h={make()} />`, true, `component Button(props: { h: { click: () => void } }) { <button onClick={props.h.click}>save</button> }`],
  ["a record built by a fn, spread onto <button>", `  fn make() => ({ onClick: save })\n  <button {...make()}>{status}</button>`, true],
  ["an imported record spread onto Button", `  <Button {...handlers} />`, true, `import { handlers } from "./handlers"\ncomponent Button(props: { click: () => void }) { <button onClick={props.click}>save</button> }`],
  ["an imported record as h", `  <Button h={handlers} />`, true, `import { handlers } from "./handlers"\ncomponent Button(props: { h: { click: () => void } }) { <button onClick={props.h.click}>save</button> }`],
  ["an imported fn's record spread onto Button", `  <Button {...make()} />`, true, `import { make } from "./handlers"\ncomponent Button(props: { click: () => void }) { <button onClick={props.click}>save</button> }`],
  ["an imported record spread onto <button>", `  <button {...elementHandlers}>{status}</button>`, true, `import { elementHandlers } from "./handlers"`],
  ["an imported record's catching click", `  <Button h={safeHandlers} />\n  <p>{note}</p>`, false, `import { safeHandlers, note } from "./handlers"\ncomponent Button(props: { h: { click: () => void } }) { <button onClick={props.h.click}>save</button> }`],
  ["Wrap spreads props onto <button> but overrides onClick", `  <Wrap onClick={save} />`, false, `component Wrap(props: { onClick: () => void }) { source shown := ""\n  action ok() { try { await props.onClick() } catch (e) { shown := "failed" } }\n  <button {...props} onClick={ok}>{shown}</button> }`],
  ["Wrap spreads props onto <button> and overrides onInput only", `  <Wrap onClick={save} />`, true, `component Wrap(props: { onClick: () => void }) { action ok() {}\n  <button {...props} onInput={ok}>save</button> }`],
  ["a destructuring's rest without onClick spread onto <button>", `  <Button onClick={save} label="x" />`, false, `component Button(props: { onClick: () => void; label: string }) { source shown := ""\n  { onClick, ...rest } = props\n  action run() { try { await onClick() } catch (e) { shown := "failed" } }\n  <button {...rest} onClick={run}>{shown}</button> }`],
  ["props[a][b].click, keys the checker cannot read", `  <Button h={{ a: { b: { click: save } } }} k="a" j="b" />`, true, `component Button(props: { h: any; k: string; j: string }) { <button onClick={props.h[props.k][props.j].click}>save</button> }`],
  ["Outer spreads onto Wrap, which overrides onClick on <button>", `  <Outer onClick={save} />`, false, `component Wrap(props: { onClick: () => void }) { source shown := ""\n  action ok() { try { await props.onClick() } catch (e) { shown := "failed" } }\n  <button {...props} onClick={ok}>{shown}</button> }\ncomponent Outer(props: { onClick: () => void }) { <Wrap {...props} /> }`],
];

// the module the review-6 rows import: a record of handlers, a fn that builds one, and a record whose click catches
const handlersModule = `export source note := ""
export action save() rejects(Error) { let r = await fetch("save") }
export action safe() { try { await save() } catch (e) { note := "failed" } }
export handlers = { click: save }
export elementHandlers = { onClick: save }
export safeHandlers = { click: safe, other: save }
export fn make() => ({ click: save })
`;
const modulesMd = "\n## Modules\n\n```rx\n-- module: ./handlers.rx\n" + handlersModule + "```\n";
const scenarioOf = (src: string) => parseScenario("rejection-control", "# control\n\n## Program\n\n```rx\n" + src + "```\n" + modulesMd, outDir);
const filesOf = (sc: ReturnType<typeof parseScenario>, src: string) => ({ ...Object.fromEntries(sc.modules), [sc.entry]: src });

let failed = 0, seq = 0;
for (const [title, body, dropped, before] of cases) {
  const src = `${before ? head.replace("export default component App() {", pre(before)) : head}\n${body}\n}\n`;
  const sc = scenarioOf(src);
  const codes = checkModules(moduleSet(sc, src)).diags.map(d => d.code);
  const crate = conform(sc.entry, filesOf(sc, src)).diags.map(d => d.code);
  const refused = codes.includes("REJECTION_DROPPED");
  const agree = JSON.stringify([...codes].sort()) === JSON.stringify([...crate].sort());
  const out = build(sc, src, []);
  const dir = `${outDir}${++seq}/`; mkdirSync(dir, { recursive: true });
  for (const [name, js] of out.views("universal")) writeFileSync(dir + name, js);
  const app = createApp(); resetErrorHalt(); unhandled.length = 0;
  const dispose = app.mount((await import(pathToFileURL(dir + out.entry).href)).default(app));
  await settle();
  const button = app.root.children.find((n: { tag?: string }) => n.tag === "button");
  if (typeof button?.props.onClick !== "function") throw new Error(title + ": missing compiled handler");
  button.props.onClick();
  flush(); await settle();
  const flight = app.flights.get("save");
  if (!flight) throw new Error(title + ": the handler did not start a save");
  const failure = new Error("offline");
  flight.reject(failure); await settle();
  // the wait a held answer stands behind may fail too, which ends the body without it (AC-1o)
  if (!unhandled.length) for (const [name, f] of app.flights) if (name !== "save") { f.reject(new Error("other")); await settle(); }
  const lost = () => unhandled.length ? unhandled.length === 1 && unhandled[0] === failure : app.log.includes("reportError(offline)");
  const frame = app.frame().replace(/\s+/g, " ").trim();
  try { dispose(); } catch {}
  const ok = agree && (dropped ? refused && lost() : (FORM.has(title) ? codes.length > 0 && codes.every(c => c === "REJECTING_FUNCTION_VALUE") : !codes.length) && !unhandled.length && frame.includes("failed"));
  if (!ok) failed++;
  console.log(`${ok ? "✓" : "✗"} ${title}: checker ${refused ? "refuses" : codes.length ? `says ${codes.join(", ")}` : "accepts"}${agree ? "" : ` (rxc: ${crate.join(", ") || "accepts"})`}; ` +
    `a rejected click ${dropped && lost() && !unhandled.length ? "is reported, and nothing shows it" : unhandled.length ? "is an unhandled rejection" : `is handled (${frame})`}`);
}

// Review 6: a closure's parameter shadows the action or the props it names — nothing calls save, so both checkers accept and
// a click rejects nothing
const quiet: [string, string, string?][] = [
  ["a closure parameter named save", `  action quiet() { status := "quiet" }\n  <Retry run={(save) => save()} fallback={quiet} />`, `component Retry(props: { run: (f: () => void) => void; fallback: () => void }) { <button onClick={() => props.run(props.fallback)}>retry</button> }`],
  ["a closure parameter named props", `  action quiet() { status := "quiet" }\n  <Button click={save} fallback={quiet} />`, `component Button(props: { click: () => void; fallback: () => void }) { fn run(f: (p: { click: () => void }) => void) => f({ click: props.fallback })\n  <button onClick={() => run((props) => props.click())}>save</button> }`],
  ["a statement-bodied closure's parameter named save", `  action quiet() { status := "quiet" }\n  <Retry run={(save) => { return save() }} fallback={quiet} />`, `component Retry(props: { run: (f: () => void) => void; fallback: () => void }) { <button onClick={() => props.run(props.fallback)}>retry</button> }`],
];
for (const [title, body, before] of quiet) {
  const src = `${before ? head.replace("export default component App() {", pre(before)) : head}\n${body}\n}\n`;
  const sc = scenarioOf(src);
  const codes = checkModules(moduleSet(sc, src)).diags.map(d => d.code);
  const crate = conform(sc.entry, filesOf(sc, src)).diags.map(d => d.code);
  const out = build(sc, src, []);
  const dir = `${outDir}${++seq}/`; mkdirSync(dir, { recursive: true });
  for (const [name, js] of out.views("universal")) writeFileSync(dir + name, js);
  const app = createApp(); resetErrorHalt(); unhandled.length = 0;
  const dispose = app.mount((await import(pathToFileURL(dir + out.entry).href)).default(app));
  await settle();
  const button = app.root.children.find((n: { tag?: string }) => n.tag === "button");
  if (typeof button?.props.onClick !== "function") throw new Error(title + ": missing compiled handler");
  button.props.onClick(); flush(); await settle();
  const started = !!app.flights.get("save");
  try { dispose(); } catch {}
  const ok = !codes.length && !crate.length && !started && !unhandled.length;
  if (!ok) failed++;
  console.log(`${ok ? "✓" : "✗"} ${title}: checker ${codes.join(", ") || "accepts"}${crate.length ? ` (rxc: ${crate.join(", ")})` : ""}; a click ${started ? "starts a save" : "starts no save"}${unhandled.length ? ", unhandled rejection" : ""}`);
}

// A `source` record is followed through its whole-value writes too, not only its first value: an event writes
// `h := { click: save }` (or a functional write), and every later call of `h.click` answers save's promise. Each button is
// clicked in order (arm first; a button that mounts after it too); a dropped row must surface the failure as
// `unhandledRejection`, a handled one must not. A handler attribute reads `h.click` when it mounts (SC-2): the row re-mounts it.
// A statement is checked against every write, also one declared after it; a function written to a source or a path of one is
// an updater (W-1a, W-6), so the write itself calls it and drops its promise.
// A functional write stores what its function answers, at the field it names (`h.click := c => save`, `cb := c => save`:
// a later call drops save's promise; `q := o => save()` stores a rejecting promise); a field it does not name keeps its value.
const mutableHead = `  action quiet() { status := "quiet" }\n  action safe() { try { await save() } catch (e) { status := "failed" } }\n  source h := { click: quiet }`;
const mutable: [string, string, boolean, string?][] = [
  ["a closure calls h.click() after an event writes h", `  action arm() { h := { click: save } }\n  <button onClick={arm}>arm</button>\n  <button onClick={() => h.click()}>{status}</button>`, true],
  ["an action's statement calls h.click() after a functional write", `  action arm() { h := o => ({ ...o, click: save }) }\n  action go() { h.click() }\n  <button onClick={arm}>arm</button>\n  <button onClick={go}>{status}</button>`, true],
  ["a component drops props.h.click() given the written h", `  action arm() { h := { click: save } }\n  <button onClick={arm}>arm</button>\n  <Button h={h} />`, true, `component Button(props: { h: { click: () => void } }) { <button onClick={() => props.h.click()}>go</button> }`],
  ["a component drops the click of {...h}", `  action arm() { h := { click: save } }\n  <button onClick={arm}>arm</button>\n  <Button {...h} />`, true, `component Button(props: { click: () => void }) { <button onClick={() => props.click()}>go</button> }`],
  ["a handler attribute h.click mounted after the write", `  source shown := false\n  action arm() { h := { click: save }; shown := true }\n  <button onClick={arm}>arm</button>\n  {if shown {\n    <button onClick={h.click}>{status}</button>\n  }}`, true],
  ["an action declared before the write calls h.click()", `  action go() { h.click() }\n  action arm() { h := { click: save } }\n  <button onClick={arm}>arm</button>\n  <button onClick={go}>{status}</button>`, true],
  ["a write of save to a path applies it as an updater", `  action arm() { h.click := save }\n  <button onClick={arm}>{status}</button>`, true],
  ["a write of save's alias to a source applies it as an updater", `  source cb := quiet\n  alias = save\n  action arm() { cb := alias }\n  <button onClick={arm}>{status}</button>`, true],
  ["a source holds a block updater's returned callback", `  source cb := quiet\n  action arm() { cb := c => { return save } }\n  <button onClick={arm}>arm</button>\n  <button onClick={() => cb()}>{status}</button>`, true],
  ["a block-local alias of a block updater", `  action arm() { let up = () => { let next = save; return next }; h.click := up }\n  <button onClick={arm}>arm</button>\n  <button onClick={() => h.click()}>{status}</button>`, true],
  ["an alias of a named updater stores a rejecting callback", `  fn next(c) { save }\n  update = next\n  action arm() { h.click := update }\n  <button onClick={arm}>arm</button>\n  <button onClick={() => h.click()}>{status}</button>`, true],
  ["a named updater stores a rejecting callback", `  fn next(c) { save }\n  action arm() { h.click := next }\n  <button onClick={arm}>arm</button>\n  <button onClick={() => h.click()}>{status}</button>`, true],
  ["a block updater returns a rejecting callback through a local", `  action arm() { h.click := c => { let next = save; return next } }\n  <button onClick={arm}>arm</button>\n  <button onClick={() => h.click()}>{status}</button>`, true],
  ["a block updater replaces a record with a catching callback", `  action arm() { h := c => { let next = safe; return { click: next } } }\n  <button onClick={arm}>arm</button>\n  <button onClick={() => h.click()}>{status}</button>`, false],
  ["a path write's updater stores save in h.click", `  action arm() { h.click := c => save }\n  <button onClick={arm}>arm</button>\n  <button onClick={() => h.click()}>{status}</button>`, true],
  ["a source's updater returns save", `  source cb := quiet\n  action arm() { cb := c => save }\n  <button onClick={arm}>arm</button>\n  <button onClick={() => cb()}>{status}</button>`, true],
  ["a path write's updater returns a catching action", `  action arm() { h.click := c => safe }\n  <button onClick={arm}>arm</button>\n  <button onClick={() => h.click()}>{status}</button>`, false],
  ["an updater of another field stores save there", `  source g := { click: quiet, other: quiet }\n  action arm() { g.other := c => save }\n  <button onClick={arm}>arm</button>\n  <button onClick={() => g.click()}>call</button>\n  <button onClick={safe}>{status}</button>`, false],
  ["a path write's updater answers save's promise", `  source p := 0\n  action arm() { h.click := c => { save(); return quiet } }\n  <button onClick={arm}>{status}</button>`, true],
  ["a source's updater answers save's promise", `  source q := { n: 0 }\n  action arm() { q := o => save() }\n  <button onClick={arm}>{status}</button>`, true],
  ["a write of a catching action to a path", `  action arm() { h.click := safe }\n  <button onClick={arm}>{status}</button>`, false],
  ["h is written with a catching action", `  action arm() { h := { click: safe } }\n  <button onClick={arm}>arm</button>\n  <button onClick={() => h.click()}>{status}</button>`, false],
  // Astra P1 (2026-12-13): a local or an argument before the write is judged once every write is known; a written alias of
  // an updater, and a whole write's updater that moves another field of the value before into click
  ["a local binds h.click() in an action declared before the write", `  action go() { let p = h.click() }\n  action arm() { h.click := c => save }\n  <button onClick={arm}>arm</button>\n  <button onClick={go}>{status}</button>`, true],
  ["an array item h.click() in an action declared before the write", `  action go() { let n = [h.click()].length }\n  action arm() { h.click := c => save }\n  <button onClick={arm}>arm</button>\n  <button onClick={go}>{status}</button>`, true],
  ["an alias of an updater written to h.click", `  up = () => save\n  action arm() { h.click := up }\n  <button onClick={arm}>arm</button>\n  <button onClick={() => h.click()}>{status}</button>`, true],
  ["a named updater moves other into click", `  source g := { click: quiet, other: save }\n  fn up(c) { ({ ...c, click: c.other }) }\n  action arm() { g := up }\n  <button onClick={arm}>arm</button>\n  <button onClick={() => g.click()}>{status}</button>`, true],
  ["a named updater moves a catching other into click", `  source g := { click: quiet, other: safe }\n  fn up(c) { ({ ...c, click: c.other }) }\n  action arm() { g := up }\n  <button onClick={arm}>arm</button>\n  <button onClick={() => g.click()}>{status}</button>`, false],
  ["a whole write's updater moves other into click", `  source g := { click: quiet, other: save }\n  action arm() { g := c => ({ ...c, click: c.other }) }\n  <button onClick={arm}>arm</button>\n  <button onClick={() => g.click()}>{status}</button>`, true],
  ["a whole write's updater moves a catching other into click", `  source g := { click: quiet, other: safe }\n  action arm() { g := c => ({ ...c, click: c.other }) }\n  <button onClick={arm}>arm</button>\n  <button onClick={() => g.click()}>{status}</button>`, false],
  // a computed key the checker can read names its field: `h[1]` and `h[k]` for `k = "other"` leave `click` as it was
  ["a write at index 1 leaves h.click", `  action arm() { h[1] := c => save }\n  <button onClick={arm}>arm</button>\n  <button onClick={() => h.click()}>call</button>\n  <button onClick={safe}>{status}</button>`, false],
  ["a write at a named key leaves h.click", `  k = "other"\n  action arm() { h[k] := c => save }\n  <button onClick={arm}>arm</button>\n  <button onClick={() => h.click()}>call</button>\n  <button onClick={safe}>{status}</button>`, false],
  ["a write at a named key click stores save there", `  k = "click"\n  action arm() { h[k] := c => save }\n  <button onClick={arm}>arm</button>\n  <button onClick={() => h.click()}>{status}</button>`, true],
  ["the written h.click is awaited in try", `  action arm() { h := { click: save } }\n  action go() { try { await h.click() } catch (e) { status := "failed" } }\n  <button onClick={arm}>arm</button>\n  <button onClick={go}>{status}</button>`, false],
];
for (const [title, body, dropped, before] of mutable) {
  const src = `${(before ? head.replace("export default component App() {", pre(before)) : head)}\n${mutableHead}\n${body}\n}\n`;
  const sc = scenarioOf(src);
  const codes = checkModules(moduleSet(sc, src)).diags.map(d => d.code);
  const crate = conform(sc.entry, filesOf(sc, src)).diags.map(d => d.code);
  const refused = codes.includes("REJECTION_DROPPED");
  const agree = JSON.stringify([...codes].sort()) === JSON.stringify([...crate].sort());
  const out = build(sc, src, []);
  const dir = `${outDir}${++seq}/`; mkdirSync(dir, { recursive: true });
  for (const [name, js] of out.views("universal")) writeFileSync(dir + name, js);
  const app = createApp(); resetErrorHalt(); unhandled.length = 0;
  const dispose = app.mount((await import(pathToFileURL(dir + out.entry).href)).default(app));
  await settle();
  const buttons = () => { const bs: { props: { onClick?: () => void } }[] = []; const walk = (n: any) => { if (n?.tag === "button") bs.push(n); for (const c of n?.children ?? []) walk(c); }; walk(app.root); return bs; };
  for (let i = 0; i < buttons().length && i < 4; i++) { buttons()[i].props.onClick?.(); flush(); await settle(); }
  const flight = app.flights.get("save");
  if (!flight) throw new Error(title + ": the clicks did not start a save");
  const failure = new Error("offline");
  flight.reject(failure); await settle();
  // the wait a held answer stands behind may fail too, which ends the body without it (AC-1o)
  if (!unhandled.length) for (const [name, f] of app.flights) if (name !== "save") { f.reject(new Error("other")); await settle(); }
  const lost = () => unhandled.length ? unhandled.length === 1 && unhandled[0] === failure : app.log.includes("reportError(offline)");
  const frame = app.frame().replace(/\s+/g, " ").trim();
  try { dispose(); } catch {}
  // Even a catching action is illegal as the updater itself. Lower it
  // unchecked here to retain the independent rejection-handling control.
  const allowed = title === "a write of a catching action to a path" ? codes.length === 1 && codes[0] === "ACTION_IN_SETTER"
    : FORM.has(title) ? codes.length > 0 && codes.every(c => c === "REJECTING_FUNCTION_VALUE") : !codes.length;
  const ok = agree && (dropped ? refused && lost() : allowed && !unhandled.length && frame.includes("failed"));
  if (!ok) failed++;
  console.log(`${ok ? "✓" : "✗"} written source: ${title}: checker ${refused ? "refuses" : codes.length ? `says ${codes.join(", ")}` : "accepts"}${agree ? "" : ` (rxc: ${crate.join(", ") || "accepts"})`}; ` +
    `a rejected save ${unhandled.length ? "is an unhandled rejection" : `is handled (${frame})`}`);
}

// Astra re-review 4: S-action-5's modules printed by each printer, installed as a compiled package, read by each checker.
const lib: Record<string, string> = {
  "/lib/cart.rx": `export error Declined(code: number) => \`declined \${code}\`\nexport action place(n: number) rejects(Declined) {\n  try { let receipt = await fetch("checkout") } catch (e) { throw Declined(n) }\n}\n`,
  "/lib/later.rx": `import { place } from "./cart"\nexport later = place\nexport handlers = { click: place }\n`,
  "/lib/picks.rx": `import { place } from "./cart"\nexport action quiet() {}\nexport fn pick(ok: boolean) => ok ? place : quiet\n`,
  "/lib/barrel.rx": `export { pick } from "./picks"\nexport { later } from "./later"\n`,
  "/lib/ui.rx": `export component Button(props: { click: () => void }) { <button onClick={props.click}>go</button> }\n` +
    `export component Wrap(props: { click: () => void }) { <Button {...props} /> }\n` +
    `export component Alias(props: { click: () => void }) { q = props\n  <Button click={q.click} /> }\n` +
    `export component HButton(props: { h: { click: () => void } }) { <button onClick={props.h.click}>go</button> }\n` +
    `export component HWrap(props: { h: { click: () => void } }) { <HButton {...props} /> }\n` +
    `export component OWrap(props: { onClick: () => void }) { source shown := ""\n  action ok() { try { await props.onClick() } catch (e) { shown := "failed" } }\n  <button {...props} onClick={ok}>{shown}</button> }\n` +
    `export component IWrap(props: { onClick: () => void }) { action ok() {}\n  <button {...props} onInput={ok}>go</button> }\n`,
  // S-module-70 (2026-12-14): a hook that answers a JS instance whose method's callback names a `handler` alias
  "/lib/host.d.rx": `export type Listener = handler () => void\nexport type Watch = (fn: () => void) => number\nexport type Host = { onIdle: (fn: Listener) => number; watch: Watch; route: (opts: { [k: string]: Listener }) => number; routeRec: (opts: Record<string, () => void>) => number }\nexport pure fn useHost(): Host instantiates\n`,
  "/lib/hooks.rx": `import { useHost } from "./host.js"\nexport fn useApp() {\n  h = useHost()\n  h\n}\n`,
};
const app = (imports: string, body: string) => `${imports}\nexport default component App() {\n  source status := ""\n${body}\n}\n`;
const pkgCatch = app(`import { place, Declined } from "@demo/moved/cart"\nimport { later } from "@demo/moved/later"\nimport { pick } from "@demo/moved/barrel"`,
  `  action a() { try { await place(1) } catch (e: Declined) { status := "a" } }\n  action b() { try { await later(1) } catch (e: Declined) { status := "b" } }\n  action c() { try { await pick(true)(1) } catch (e: Declined) { status := "c" } }\n  <button onClick={a}>{status}</button>\n  <button onClick={b}>{status}</button>\n  <button onClick={c}>{status}</button>`);
const localCatch = app(`import { Declined } from "./cart"\nimport { place } from "@demo/moved/cart"\nimport { later } from "@demo/moved/later"\nimport { pick } from "@demo/moved/barrel"`,
  `  action a() { try { await place(1) } catch (e: Declined) { status := "a" } }\n  action b() { try { await later(1) } catch (e: Declined) { status := "b" } }\n  action c() { try { await pick(true)(1) } catch (e: Declined) { status := "c" } }\n  <button onClick={a}>{status}</button>\n  <button onClick={b}>{status}</button>\n  <button onClick={c}>{status}</button>`);
const dropped = app(`import { place } from "@demo/moved/cart"\nimport { Button } from "@demo/moved/ui"`, `  <Button click={place} />`);
const droppedWrap = app(`import { place } from "@demo/moved/cart"\nimport { Wrap } from "@demo/moved/ui"`, `  <Wrap click={place} />`);
const droppedAlias = app(`import { place } from "@demo/moved/cart"\nimport { Alias } from "@demo/moved/ui"`, `  <Alias click={place} />`);
const nested = app(`import { place } from "@demo/moved/cart"\nimport { HButton, HWrap } from "@demo/moved/ui"`, `  <HButton h={{ click: place }} />\n  <HWrap h={{ click: place }} />`);
const overridden = app(`import { place } from "@demo/moved/cart"\nimport { OWrap, IWrap } from "@demo/moved/ui"`, `  <OWrap onClick={place} />\n  <IWrap onClick={place} />`);
const importedRecord = app(`import { handlers } from "@demo/moved/later"\nimport { Button } from "@demo/moved/ui"`, `  <Button {...handlers} />`);
const hookDropped = app(`import { place } from "@demo/moved/cart"\nimport { useApp } from "@demo/moved/hooks"`, `  h = useApp()\n  w = h.onIdle(place)\n  <button onClick={() => { h.watch(place) }}>{w}</button>`);
const hookHandler = app(`import { useApp } from "@demo/moved/hooks"`, `  h = useApp()\n  w = h.onIdle(() => { status := "idle" })\n  <p>{w} {status}</p>`);
// Astra P1 (2026-12-14): callbacks keyed by any name — an index signature of a `handler` alias, `Record<string, …>`
const hookRoute = app(`import { place } from "@demo/moved/cart"\nimport { useApp } from "@demo/moved/hooks"`, `  h = useApp()\n  w = h.route({ loader: place })\n  v = h.route({ other: () => { status := "x" } })\n  <p>{w} {v} {status}</p>`);
const hookRec = app(`import { useApp } from "@demo/moved/hooks"`, `  h = useApp()\n  action bump() { status := "b" }\n  w = h.routeRec({ x: bump })\n  <p>{w} {status}</p>`);
const readLib = (p: string) => lib[p];
const printed: Record<string, Record<string, string>> = {
  ref: Object.fromEntries(Object.keys(lib).map(p => [p, p.endsWith(".d.rx") ? lib[p] : printSignature(checkModules(loadModules(p, readLib)).sigs.get(p)!)])),
  rxc: Object.fromEntries(Object.keys(lib).map(p => [p, p.endsWith(".d.rx") ? lib[p] : conform(p, lib).sigs[p]])),
};
for (const [printer, sigs] of Object.entries(printed)) {
  const files: Record<string, string> = {
    ...installedFixture("@demo/moved", Object.fromEntries(Object.entries(sigs).map(([p, text]) =>
      [p.slice(5).replace(/(\.d)?\.rx$/, ""), text]))),
    "/app/cart.rx": "export error Declined(code: number) => `local ${code}`\n",
  };
  const checkers: Record<string, (entry: string, src: string) => string[]> = {
    ref: (entry, src) => checkModules(loadModules(entry, p => p === entry ? src : files[p])).diags.map(d => `${d.line} ${d.code}`),
    rxc: (entry, src) => conform(entry, { ...files, [entry]: src }).diags.map(d => `${d.line} ${d.code}`),
  };
  for (const [checker, check] of Object.entries(checkers)) {
    const rows: [string, string, string[]][] = [
      ["the package's Declined covers place, later and pick(true)", pkgCatch, []],
      ["a local Declined covers none of them", localCatch, ["7 UNCAUGHT_ACTION_FAILURE", "8 UNCAUGHT_ACTION_FAILURE", "9 UNCAUGHT_ACTION_FAILURE"]],
      ["the installed Button drops its click", dropped, ["5 REJECTION_DROPPED"]],
      ["the installed Wrap spreads its click onto Button", droppedWrap, ["5 REJECTION_DROPPED"]],
      ["the installed Alias gives q.click on, q = props", droppedAlias, ["5 REJECTION_DROPPED"]],
      ["the installed HButton and HWrap call h.click", nested, ["5 REJECTION_DROPPED", "6 REJECTION_DROPPED"]],
      ["the installed OWrap overrides onClick; IWrap only onInput", overridden, ["6 REJECTION_DROPPED"]],
      ["the package's record spread onto the installed Button", importedRecord, ["5 REJECTION_DROPPED"]],
      ["the installed hook's instance drops a callback typed by alias, and by its method's alias", hookDropped, ["6 REJECTION_DROPPED", "7 REJECTION_DROPPED"]],
      ["a closure that writes at the installed hook's `handler` alias is a handler's", hookHandler, []],
      ["the installed hook's instance drops an action under any key of a `handler` index field; a writing closure there is a handler's", hookRoute, ["6 REJECTION_DROPPED"]],
      ["the installed hook's instance calls an action under a key of `Record<string, () => void>` while rendering", hookRec, ["6 ACTION_CALLED_IN_OWNED_SCOPE"]],
    ];
    for (const [title, src, want] of rows) {
      let got: string[]; try { got = check("/app/main.rx", src).sort(); } catch (e) { got = [`throws ${(e as Error).message}`]; }
      const ok = JSON.stringify(got) === JSON.stringify(want);
      if (!ok) failed++;
      console.log(`${ok ? "✓" : "✗"} installed, printed by ${printer}, checked by ${checker}: ${title}${ok ? "" : ` — got ${got.join(", ") || "nothing"}, want ${want.join(", ") || "nothing"}`}`);
    }
  }
}
process.exit(failed ? 1 : 0);
