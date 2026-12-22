// DV-35 (spec/05): an action launched while effects run holds the next write in the page, whatever it writes.
//   cd ref && node --conditions=browser oracle/repros/dv35-effect-action.mjs
// Plain Solid 2 (no ReactiveScript). `save` writes nothing; after it is launched, `other` is set by somebody else. The
// spec's frames (AC-1) show `other` at once: a change holds what it wrote. Launched from onFlush, or with a write nobody
// reads right after it (what RX's runtime adds), Solid shows it too.
import { action, createEffect, createRenderEffect, createRoot, createSignal, flush, onFlush, onSettled } from "solid-js";
const tick = async () => { await new Promise(r => setTimeout(r, 0)); flush(); };
for (const [kind, launch] of [
  ["apply", save => { save(); }], ["onSettled", save => { onSettled(() => { save(); }); }],
  ["onFlush", save => { onFlush(() => { save(); }); }], ["apply, then a write", save => { save(); createSignal(0)[1](1); }]]) {
  let shown = "", end;
  await createRoot(async dispose => {
    const [draft, setDraft] = createSignal("a"), [other, setOther] = createSignal(0);
    const save = action(function* () { yield new Promise(r => { end = r; }); });
    let first = true;
    createEffect(() => draft(), () => { if (first) first = false; else launch(save); });
    createRenderEffect(() => `${draft()} ${other()}`, v => { shown = v; });
    const out = []; const say = async () => { await tick(); out.push(shown); };
    await say(); setDraft("ab"); await say(); setOther(1); await say(); end(); await say();
    console.log(kind.padEnd(20), out.join(" | "));
    dispose();
  });
}
