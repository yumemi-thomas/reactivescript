// Blocker 3: a branch that awaits and then returns or throws does not reach what follows. Each "ok" row must compile; each
// "late" row must still be refused (PROP_AFTER_AWAIT / EXPIRED_EVENT_FIELD). Then two run in the browser.
import { chk, run, h } from "./lib.mjs";
const host = { "host.js": `window.log = [];\nexport const ask = async () => { window.log.push("ask"); };\nexport const open = id => { window.log.push("open " + id); };\nexport const fail = () => new Error("x");`,
  "host.d.rx": `export fn ask(): Promise<void>\nexport fn open(id: number): void\nexport pure fn fail(): Error\n` };
const ed = body => ({ ...host, "main.rx": `import { ask, open, fail } from "./host.js"
component Ed(props: { note: { id: number; body: string } }) {
  source draft := ""
  action save() {
${body}
  }
  <div><input id="d" onInput={e => { draft := e.currentTarget.value }} /><button id="s" onClick={() => { save() }}>save</button></div>
}
export default component App() {
  source cur := { id: 1, body: "a" }
  <div><Ed note={cur} /><button id="sw" onClick={() => { cur := { id: 2, body: "b" } }}>sw</button></div>
}` });
const ev = body => ({ ...host, "main.rx": `import { ask, open } from "./host.js"
export default component App() {
  source draft := ""
  <form id="f" onSubmit={e => { ${body} }}><input id="d" onInput={x => { draft := x.currentTarget.value }} /><button id="s">go</button></form>
}` });
const rows = [
  ["ok   return after try/await", ed(`    if (draft == "") { try { await ask() } catch (e) {} return }\n    open(props.note.id)`)],
  ["ok   throw after await", ed(`    if (draft == "") { await ask()\n throw fail() }\n    open(props.note.id)`)],
  ["ok   nested return", ed(`    if (draft == "") { if (draft.length == 0) { await ask()\n return } else { return } }\n    open(props.note.id)`)],
  ["ok   try body returns, finally plain", ed(`    if (draft == "") { try { await ask()\n return } finally { open(0) } }\n    open(props.note.id)`)],
  ["ok   catch returns", ed(`    if (draft == "") { try { await ask() } catch (e) { return }\n return }\n    open(props.note.id)`)],
  ["late fallthrough after await", ed(`    if (draft == "") { await ask() }\n    open(props.note.id)`)],
  ["late catch falls through", ed(`    try { await ask()\n return } catch (e) { open(0) }\n    open(props.note.id)`)],
  ["late else returns, then awaited", ed(`    if (draft == "") { await ask() } else { return }\n    open(props.note.id)`)],
  ["late finally reads", ed(`    try { await ask()\n return } finally { open(props.note.id) }`)],
  ["ok   event: return after await", ev(`if (draft == "") { action { await ask() }\n return }\n e.preventDefault()`)],
  ["ok   event: async branch returns", ev(`if (draft == "") { open(0)\n return }\n e.preventDefault()`)],
];
for (const [n, f] of rows) chk(n, f);
// the handler form the review named: an async handler that awaits in a branch that returns
const evAsync = body => ({ ...host, "main.rx": `import { ask, open } from "./host.js"
export default component App() {
  source draft := ""
  action go(e: SubmitEvent) {
${body}
  }
  <form id="f" onSubmit={e => { go(e) }}><input id="d" onInput={x => { draft := x.currentTarget.value }} /><button id="s">go</button></form>
}` });
chk("ok   event action: return after await", evAsync(`    if (draft == "") { try { await ask() } catch (x) {} return }\n    e.preventDefault()`));
chk("late event action: fallthrough", evAsync(`    if (draft == "") { await ask() }\n    e.preventDefault()`));
for (const mode of ["development", "production"]) {
  await run("return after try/await: typed then saved", ed(`    if (draft == "") { try { await ask() } catch (e) {} return }\n    open(props.note.id)`), async p => { await p.click("#s"); await p.waitForTimeout(30); await p.fill("#d", "x"); await p.click("#s"); await p.waitForTimeout(30); return p.evaluate(() => window.log); }, { mode });
}
await h.closeBrowser();
