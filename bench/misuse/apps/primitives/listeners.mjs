// Separate runtime experiment. None of these observations enter static scoring.
import assert from "node:assert/strict";
import * as h from "../../lib/harness.mjs";
import { loadApp, loadCases } from "../../lib/apps.mjs";
import { runtime } from "../../lib/runtime.mjs";
import { nativePrimitives } from "./native.mjs";

const app = await loadApp("primitives"), spec = await loadCases("primitives");
nativePrimitives(app, spec);
h.useRxc(h.rxcSnapshot().path);
h.workspace();
const { dir } = h.stage(app, "native", { suffix: "-listeners" });
try {
  for (const variant of ["base", "p01", "p01-copy", "p02", "p03", "p03-copy"]) {
    const id = variant.split("-")[0];
    const edits = spec.cases.find(c => c.id === id)?.edits ?? [];
    const applied = h.applyEdits(dir, edits.map(([file, from, to]) => [file, from,
      id === variant ? to : to.replace(/makeEventListener\(bus, "reload", .*?\}\)/, "let stopUnused = $&; let copy = stopUnused")]));
    try {
      if (id === "p03") {
        const { diags } = h.check(dir, app.entries[0], { spa: app.spa });
        assert.ok(diags.some(d => d.code === "DISPOSER_DROPPED"), JSON.stringify(diags));
        console.log(variant, "refused");
        continue;
      }
      const counts = [];
      const r = await runtime(app, dir, { drive: async runner => {
        const page = await runner.open(await runner.serve());
        const count = () => page.evaluate(() => globalThis.__notes.busListeners ?? 0);
        for (let i = 0; i < 2; i++) {
          await page.locator(".open").first().click();
          await page.locator(".body").focus();
          await page.locator(".body").blur();
          await page.waitForTimeout(120);
          const open = await count();
          await page.keyboard.press("Escape");
          await page.locator(".body").waitFor({ state: "hidden" });
          await page.waitForTimeout(140);
          counts.push({ open, closed: await count() });
        }
      } });
      assert.ok(r.compiled && !r.error && !r.stopped && !r.problems.length, JSON.stringify(r));
      assert.deepEqual(counts, Array(2).fill({ open: 1, closed: 0 }));
      console.log(variant, counts);
    } finally { applied.undo(); }
  }
  // p12 leaves an unused timer handle. Close while the flash timer is armed.
  for (const id of ["base", "p12"]) {
    const applied = h.applyEdits(dir, spec.cases.find(c => c.id === id)?.edits ?? []);
    const runner = new h.Runner(dir, app.entries[0], app.spa);
    try {
      const page = await runner.page();
      await page.addInitScript(() => {
        const schedule = window.setTimeout, clear = window.clearTimeout;
        const pending = new Set();
        window.flash = { pending, fired: 0, armed: 0 };
        window.setTimeout = (f, ms, ...args) => {
          if (ms !== 300) return schedule(f, ms, ...args);
          const id = schedule(() => { pending.delete(id); window.flash.fired++; f(...args); }, ms);
          pending.add(id);
          window.flash.armed++;
          return id;
        };
        // Browser timeout and interval IDs share a pool. makeTimer uses clearInterval.
        window.clearTimeout = window.clearInterval = id => { pending.delete(id); clear(id); };
      });
      await page.goto(await runner.serve());
      await page.locator(".open").first().click();
      await page.locator(".body").fill("flash");
      await page.keyboard.press("Control+s");
      await page.waitForFunction(() => window.flash.pending.size > 0);
      await page.keyboard.press("Escape");
      await page.locator(".body").waitFor({ state: "hidden" });
      await page.waitForTimeout(350);
      const counts = await page.evaluate(() => [window.flash.armed, window.flash.pending.size, window.flash.fired]);
      assert.deepEqual(counts, [1, 0, 0]);
      assert.deepEqual(runner.problems, []);
      console.log(id, "flash timers armed, pending, fired", counts);
    } finally { applied.undo(); await runner.close(); }
  }
  // The regular drive never unmounts the root. Count the one-second polling
  // interval separately from the app's 100ms session clock.
  for (const id of ["base", "p40", "conditional", "cleanup"]) {
    const edits = id === "base" ? [] : spec.cases.find(c => c.id === "p40").edits;
    const applied = h.applyEdits(dir, edits.map(([file, from, to]) => [file, from,
      id === "p40" ? to : to.replace(/poll = (makeTimer.*)/,
        id === "conditional" ? "effect (online) { let stop = $1; if ($0) { return stop } }" : "effect () { let stop = $1; return stop }")]));
    const runner = new h.Runner(dir, app.entries[0], app.spa);
    try {
      const page = await runner.page();
      await page.addInitScript(() => {
        const schedule = window.setInterval;
        window.ticks = 0;
        window.setInterval = (fn, ms, ...args) => schedule(ms === 1000
          ? (...xs) => { window.ticks++; fn(...xs); } : fn, ms, ...args);
      });
      await page.goto(await runner.serve({ exposeDispose: true }));
      await page.locator(".note").first().waitFor();
      await page.waitForTimeout(1200);
      const before = await page.evaluate(() => { window.__dispose(); return window.ticks; });
      await page.waitForTimeout(2000);
      const after = await page.evaluate(() => window.ticks);
      assert.equal(before > 0, id !== "base");
      assert.equal(after, before);
      console.log(id, { ticksAtUnmount: before, ticksAfterUnmount: after - before });
    } finally { applied.undo(); await runner.close(); }
  }
} finally { await h.closeBrowser(); }
process.exit(0);
