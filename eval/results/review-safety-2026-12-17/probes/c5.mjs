import { chk, clean, run, h } from "./lib.mjs";
// false-positive controls for feedback rule, peek and seeds, plus the hang a static rule misses
const host = { "host.js": "export const wait = async () => {}; export const size = el => 1; export const note = x => { (window.log ??= []).push(x); }", "host.d.rx": "export fn wait(): Promise<void>\nexport fn size(el: any): number\nexport fn note(x: any): void" };
const A = (d, v = "<p>{n}</p>") => ({ ...host, "main.rx": `import { wait, size, note } from "./host.js"
export default component App() {
  source n := 0
  source box: HTMLElement | undefined := undefined
  ${d}
  ${v}
}` });
const t = (n, f) => clean(chk(n, f).dir);
await run("onSettled writes own input", A("effect (n) { note($0); if ($0 > 0) { onSettled(() => { n := v => v + 1 }) } }", "<button onClick={() => { n := 1 }}>{n}</button>"), async p => { await p.click("button"); await p.waitForTimeout(200); return [await p.textContent("button"), (await p.evaluate(() => window.log)).length]; });
for (const [k, use] of [["if narrowed", "{if cur { <Ed note={cur} saved={saved} /> }}"], ["key=", "{if cur { <Ed key={cur.id} note={cur} saved={saved} /> }}"], ["for [cur]", "{if cur { {for c in [cur] { <Ed note={c} saved={saved} /> }} }}"]]) for (const what of ["close", "switch"])
await run(`post-wait prop read: ${k}, ${what}`, { ...host, "host.js": host["host.js"] + "; export const send = v => new Promise(r => { window.ok = r; });", "host.d.rx": host["host.d.rx"] + "\nexport fn send(v: any): Promise<void>", "main.rx": `import { send } from "./host.js"
component Ed(props: { note: { id: number }; saved: (id: number) => void }) { action save() { try { await send(1) } catch (e) {}; props.saved(props.note.id) }
 <button id="s" onClick={save}>{props.note.id}</button> }
export default component App() { source cur: { id: number } | null := { id: 1 }
  source msg := "-"
  action saved(id: number) { msg := "saved " + id }
  <div><p>{msg}</p><button id="close" onClick={() => { cur := null }}>x</button><button id="switch" onClick={() => { cur := { id: 2 } }}>y</button>${use}</div> }` }, async p => { await p.click("#s"); await p.click("#" + what); await p.waitForTimeout(30); await p.evaluate(() => window.ok()); await p.waitForTimeout(50); return p.textContent("p"); });
await h.closeBrowser();
