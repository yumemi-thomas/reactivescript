// DV-34 (spec/05): a keyed row whose key goes A -> B -> A before B has loaded is made again, though A never left the
// screen, and <For> runs A's cleanup when B is asked for, while A is still shown.
//   cd ref && node --conditions=browser oracle/repros/dv34-keyed-back.mjs
// Plain Solid 2 (no ReactiveScript): a signal `id`, a row per value of it that asks for its data, a Loading around. The
// spec's frames (RG-2a, H-2) keep A#1, its state and its cleanup, for as long as it is on screen and `id` is A.
import { createRoot, createSignal, createMemo, Loading, createComponent, For, Show, flush, onCleanup, createRenderEffect } from "solid-js";
const tick = async () => { for (let i = 0; i < 5; i++) await new Promise(r => setTimeout(r, 0)); flush(); };
const flat = v => typeof v === "function" ? flat(v()) : Array.isArray(v) ? v.map(flat).join("") : String(v);
for (const kind of ["For", "Show keyed"]) {
  const out = [], log = []; let made = 0, shown = "";
  await createRoot(async dispose => {
    const [id, setId] = createSignal("A");
    const Page = k => { const n = ++made; onCleanup(() => log.push(`end ${k}#${n}`)); const d = createMemo(() => new Promise(ok => out.push({ k, ok }))); return createMemo(() => `${k}#${n}:${d()}`); };
    const view = kind === "For" ? createComponent(For, { get each() { return [id()]; }, children: Page }) : createComponent(Show, { get when() { return id(); }, keyed: true, children: Page });
    const body = createComponent(Loading, { fallback: "loading", get children() { return view; } });
    createRenderEffect(() => flat(body), v => { shown = v; });
    const say = w => console.log(kind.padEnd(10), w.padEnd(24), shown.padEnd(10), JSON.stringify(log));
    flush(); await tick(); say("mount"); out[0].ok("a"); await tick(); say("A answered");
    setId("B"); flush(); await tick(); say("B, unanswered");
    setId("A"); flush(); await tick(); say("back to A");
    for (const o of out) o.ok(o.k.toLowerCase() + "'"); await tick(); say("all answered");
    dispose();
  });
}
