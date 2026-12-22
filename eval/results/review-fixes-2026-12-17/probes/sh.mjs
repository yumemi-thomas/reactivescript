// Shown (RG-1c): held closes, speculative values, async conditions, hydration
import { run, h } from "./lib.mjs";
const host = { "host.js": `const w = globalThis; w.gates ??= []; w.log ??= [];
export const gate = t => new Promise((r, j) => w.gates.push(r)); export const note = s => { w.log.push(String(s)); };
export const load = async id => ({ id, body: "b" + id });
export const frame = f => { const el = document.createElement("iframe"); document.body.append(el); const i = el.contentDocument.createElement("input"); i.value = "typed"; el.contentDocument.body.append(i); i.addEventListener("input", f); w.fire = () => i.dispatchEvent(new el.contentWindow.Event("input")); };`, "host.d.rx": `export fn gate(t: string): Promise<void>
export fn note(s: any): void
export pure fn load(id: number): Promise<{ id: number; body: string }>
export fn frame(f: handler (e: any) => void): void
` };
const app = (act, region = `{if cur { <span><b>{cur.id}{cur.body}</b><button id="r" onClick={() => { note(cur.id) }}>read</button></span> }}`, decl = "source cur: { id: number; body: string } | null := { id: 1, body: \"one\" }") => ({ ...host, "main.rx": `import { gate, note, load, frame } from "./host.js"
export default component App() {
  ${decl}
  source n := 0
  action go() { ${act} }
  <div><button id="go" onClick={() => { go() }}>go</button><button id="n" onClick={() => { n := v => v + 1 }}>{n}</button>${region}</div>
}` });
const st = (...ids) => async p => { const o = []; for (const i of ids) { if (i === "gate") await p.evaluate(() => gates.shift()?.()); else await p.click("#" + i, { timeout: 500 }).catch(() => o.push("no#" + i)); await p.waitForTimeout(40); o.push(i + ":" + (await p.textContent("#app")) + " log=" + (await p.evaluate(() => log.join(",")))); } return o; };
await run("held switch then held close: what a click reads", app("cur := { id: 2, body: 'two' }; try { await gate('a') } catch (e) {}\n cur := null; try { await gate('b') } catch (e) {}"), st("go", "r", "gate", "r", "n", "r", "gate", "n"));
await run("held close, region clicked", app("cur := null; try { await gate('a') } catch (e) {}"), st("go", "r", "n", "r", "gate"));
await run("held close then reopened with other", app("cur := null; try { await gate('a') } catch (e) {}\n cur := { id: 3, body: 'three' }"), st("go", "r", "gate", "r"));
await run("guess null", app("guess cur := null; try { await gate('a') } catch (e) {}"), st("go", "r", "gate", "r"));
await run("async condition", app("id := v => v + 1", `{loading fallback <i>wait</i> {if doc { <span>{doc.id}{doc.body}<button id="r" onClick={() => { note(doc.id) }}>read</button></span> }}}`, "source id := 1\n  doc = await load(id)"), st("r", "go", "r", "go", "r"));
for (const ssr of [true]) await run("hydrated region: adopt, toggle, read", app("cur := v => v ? null : { id: 5, body: 'five' }", `{if cur { <span><b>{cur.id}{cur.body}</b><button id="r" onClick={() => { note(cur.id) }}>read</button>{if n { <i>n{n}</i> }}</span> }}<u>{n}</u>`), st("r", "n", "go", "n", "go", "r"), { ssr });
await run("iframe event currentTarget late", app("note('x')", "", "effect () { frame(e => { try { await gate('f') } catch (x) {}\n note(e.currentTarget.value) }) }"), async p => { await p.evaluate(() => window.fire()); await p.evaluate(() => gates.shift()()); await p.waitForTimeout(30); return p.evaluate(() => log); });
await h.closeBrowser();
