// Extra behavioural checks, separate from the unchanged forty edits and scoring.
import assert from "node:assert/strict";
import * as h from "../../lib/harness.mjs";
import { loadApp, loadCases } from "../../lib/apps.mjs";
import { nativePrimitives } from "./native.mjs";

h.useRxc(h.rxcSnapshot().path);
h.workspace();
async function probe(mode) {
  const app = await loadApp("primitives"), spec = await loadCases("primitives");
  if (mode === "native") nativePrimitives(app, spec);
  const { dir } = h.stage(app, mode, { suffix: "-lifetimes" });
  const edits = id => spec.cases.find(c => c.id === id)?.edits ?? [];
  const edit = (from, to) => ["main.rx", from, to];
  async function run(label, changes, drive, init) {
    const applied = h.applyEdits(dir, changes);
    const runner = new h.Runner(dir, app.entries[0], app.spa);
    try {
      const result = h.check(dir, app.entries[0], { spa: app.spa });
      assert.deepEqual(result.diags, [], JSON.stringify(result.diags));
      const page = await runner.page();
      if (init) await page.addInitScript(init);
      await page.goto(await runner.serve({ exposeDispose: true }));
      await page.locator(".note").first().waitFor();
      const observation = await drive(page);
      console.log(mode, label, JSON.stringify(observation));
      assert.deepEqual(runner.problems, []);
      return result.advice;
    } finally { applied.undo(); await runner.close(); }
  }
  for (const keyed of [false, true]) {
    const changes = edits("p36").slice();
    if (keyed) changes.push(edit("<Editor note={current}", "<Editor key={current.id} note={current}"));
    const advice = await run(keyed ? "keyed" : "p36", changes, async page => {
      await page.locator(".open").nth(0).click();
      await page.locator(".body").fill("draft A");
      await page.locator(".open").nth(1).click();
      await page.waitForFunction(() => document.querySelector(".title")?.textContent === "banana 2");
      await page.keyboard.press("Control+s");
      await page.waitForFunction(() => window.__notes.saves.length);
      const saved = await page.evaluate(() => window.__notes.saves.at(-1));
      assert.deepEqual(saved, { id: 2, body: keyed ? "note 2" : "draft A" });
      return saved;
    });
    assert.equal(advice.some(d => d.code === "DRAFT_IDENTITY"), !keyed);
  }
  for (const id of ["base", "p25"]) await run(id + " sustained typing", edits(id), async page => {
    const during = await page.evaluate(async () => {
      const input = document.querySelector(".search");
      for (const key of "apricot") {
        input.value += key;
        input.dispatchEvent(new Event("input", { bubbles: true }));
        await new Promise(resolve => setTimeout(resolve, 55));
      }
      return window.__notes.fetches.map(x => x.query).filter(Boolean);
    });
    await page.waitForFunction(() => window.__notes.fetches.at(-1).query === "apricot");
    assert.equal(during.some(q => q !== "apricot"), id === "p25");
    return { during, final: "apricot" };
  });
  const marker = '<li class="end" ref={(el: HTMLElement) => { end := el }} style="height:4px">end</li>';
  for (const id of ["base", "p29"]) await run(id + " replace", [
    ...edits(id), edit("  source end:", "  source marker := 0\n  source end:"),
    edit(marker, '{for m in [marker] { ' + marker + ' }}'),
    edit('  <header class=', '  <button class="replace" onClick={() => { marker := marker + 1 }}>replace</button>\n  <header class='),
  ], async page => {
    const counts = [];
    for (let i = 0; i < 3; i++) {
      if (i) await page.locator(".replace").click();
      await page.waitForFunction(i => window.observed.size && window.observed.has(document.querySelector(".end")) && window.seen.size === i + 1, i);
      counts.push(await page.evaluate(() => window.observed.size));
    }
    counts.push(await page.evaluate(() => { window.__dispose(); return window.observed.size; }));
    assert.deepEqual(counts, id === "p29" && mode === "reviewed" ? [1, 2, 3, 0] : [1, 1, 1, 0]);
    return counts;
  }, () => {
    window.observed = new Set();
    window.seen = new Set();
    window.IntersectionObserver = class {
      observe(el) { window.observed.add(el); window.seen.add(el); }
      unobserve(el) { window.observed.delete(el); }
      disconnect() { window.observed.clear(); }
    };
  });
}
try { for (const mode of ["reviewed", "native"]) await probe(mode); }
finally { await h.closeBrowser(); }
