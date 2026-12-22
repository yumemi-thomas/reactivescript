// narrowed reads / late reads after close or switch
import { run, h, side } from "./lib.mjs";
const host = { "host.js": `window.saves = []; window.gates = []; window.log = [];
export const check = b => new Promise((r, j) => window.gates.push({ ok: () => r(b), no: () => j(Error("no")) }));
export const save = async (id, body) => { window.saves.push([id, body]); };
export const note = x => { window.log.push(x); };
export const later = f => { const g = { ok: f }; window.gates.push(g); return () => { g.ok = () => {}; }; };
export const setIn = f => { window.gates.push({ ok: f }); };`, "host.d.rx": `export fn check(b: string): Promise<string>
export fn save(id: number, body: string): Promise<void>
export fn note(x: any): void
export fn setIn(f: handler () => void): void
export fn later(f: handler () => void): cleanup () => void` };
const N = `type Note = { id: number; body: string }`;
const app = (comp, use, decl = "") => ({ ...host, "main.rx": `import { check, save, note, later, setIn } from "./host.js"
${N}
${comp}
export default component App() {
  source cur: Note | null := { id: 1, body: "one" }
  source msg := "-"
  source draft := ""
  ${decl}
  action saved(id: number) { msg := "saved " + id }
  <div><p>{msg}{draft}</p><button id="switch" onClick={() => { cur := { id: 2, body: "two" } }}>2</button><button id="edit" onClick={() => { cur := { id: 1, body: "edited" } }}>e</button><button id="close" onClick={() => { cur := null }}>x</button>${use}</div>
}` });
const Ed = (body, extra = "") => `component Ed(props: { note: Note; saved: (id: number) => void }) {
  source draft := peek(props.note.body)
  ${extra}
  <div><input value={draft} onInput={e => { ${body === "auto" ? "draft := e.currentTarget.value" : "draft := e.currentTarget.value"} }} /><button id="s" onClick={() => { ${body} }}>s{props.note.id}</button></div>
}`;
const D = (...mv) => async p => { await p.fill("input", "DRAFT"); await p.click("#s").catch(() => {}); for (const m of mv) { await p.click("#" + m); await p.waitForTimeout(30); } await p.evaluate(() => gates.forEach(g => g.ok())); await p.waitForTimeout(60); return [await p.evaluate(() => saves), await p.evaluate(() => log), await p.textContent("p")]; };
const keyed = "{if cur { <Ed key={cur.id} note={cur} saved={saved} /> }}", unkeyed = "{if cur { <Ed note={cur} saved={saved} /> }}", forr = "{if cur { {for id in [cur.id] { <Ed note={cur} saved={saved} /> }} }}";
// inline editor in the region itself, no component: the parent's action reads the narrowed cur after the wait
const inline = b => `{if cur { <span><input value={draft} onInput={e => { draft := e.currentTarget.value }} /><button id="s" onClick={() => { ${b} }}>s{cur.id}</button></span> }}`;
const K = [["keyed", keyed], ["unkeyed", unkeyed], ["for-row", forr]];
// 1 debounce autosave: a timer in an effect's apply, no cleanup word used; setIn = plain timer
for (const [n, u] of K) for (const mv of [["switch"], ["close"]]) {
  await run(`${n} debounced save via timer (${mv})`, app(Ed("let d = draft; setIn(() => { save(props.note.id, d) })"), u), D(...mv));
}
await run(`keyed unmount-flush in cleanup (switch)`, app(Ed("note(1)", `effect changes (draft) { let d = $0; later(() => { save(props.note.id, d) }) }\n  effect () { cleanup { save(props.note.id, draft) } }`), keyed), D("switch"));
await run(`keyed unmount-flush in cleanup (close)`, app(Ed("note(1)", `effect () { cleanup { save(props.note.id, draft) } }`), keyed), D("close"));
for (const mv of [["switch"], ["close"], ["edit"], ["close", "switch"]]) {
  await run(`inline region: async action reads cur after wait (${mv})`, app("", inline("action { try { let ok = await check(draft); await save(cur.id, ok) } catch (e) {} }")), D(...mv));
  await run(`inline region: alias let c = cur (${mv})`, app("", inline("let c = cur; action { try { let ok = await check(draft); await save(c.id, ok) } catch (e) {} }")), D(...mv));
  await run(`App action with param row (${mv})`, app("", inline("send(cur)"), "action send(n: Note) { try { let ok = await check(draft); await save(n.id, ok) } catch (e) {} }"), D(...mv));
}
await run(`alias let p = props (switch)`, app(Ed("action { let p = props; try { let ok = await check(draft); await save(p.note.id, ok) } catch (e) {} }"), keyed), D("switch"));
await run(`alias let p = props unkeyed (switch)`, app(Ed("action { let p = props; try { let ok = await check(draft); await save(p.note.id, ok) } catch (e) {} }"), unkeyed), D("switch"));
await run(`finally + callback after close`, app(Ed("action { let id = props.note.id; try { let ok = await check(draft); await save(id, ok) } catch (e) {} finally { await check('f'); note('fin'); props.saved(id) } }"), keyed), async p => { const a = await D("close")(p); await p.evaluate(() => gates.forEach(g => g.ok())); await p.waitForTimeout(60); return [a, await p.evaluate(() => log), await p.textContent("p")]; });
await h.closeBrowser();
