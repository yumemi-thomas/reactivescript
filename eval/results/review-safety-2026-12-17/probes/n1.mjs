// independent teardown evidence for native p01, p12, p40: switching notes directly, root disposal, and repeated saves
process.env.MISUSE_OUT = import.meta.dirname + "/full";
const { h } = await import("./lib.mjs"); const R = "/Users/thomas/dev/reactivescript/bench/misuse/";
const { loadApp, loadCases } = await import(R + "lib/apps.mjs"); const { nativePrimitives } = await import(R + "apps/primitives/native.mjs");
const app = await loadApp("primitives"), spec = await loadCases("primitives"); nativePrimitives(app, spec);
const { dir } = h.stage(app, "native", { suffix: "-mine" });
for (const id of ["base", "p01", "p12", "p40"]) for (const mode of ["development", "production"]) {
  const u = h.applyEdits(dir, spec.cases.find(c => c.id === id)?.edits ?? []); const r = new h.Runner(dir, app.entries[0], app.spa, mode);
  try { const p = await r.page();
    await p.addInitScript(() => { const T = window.T = { t300: new Set(), fired300: 0, i1000: new Set(), ticks: 0 }; const st = setTimeout, ct = clearTimeout, si = setInterval; window.setTimeout = (f, ms, ...a) => { const id = st(() => { if (ms === 300) { T.t300.delete(id); T.fired300++; } f(...a); }, ms); if (ms === 300) T.t300.add(id); return id; }; window.setInterval = (f, ms, ...a) => { const id = si(() => { if (ms === 1000) T.ticks++; f(...a); }, ms); if (ms === 1000) T.i1000.add(id); return id; }; window.clearTimeout = window.clearInterval = id => { T.t300.delete(id); T.i1000.delete(id); ct(id); }; });
    await p.goto(await r.serve({ exposeDispose: true })); await p.locator(".open").nth(1).waitFor();
    const bus = []; for (const i of [0, 1, 0, 2, 1]) { await p.locator(".open").nth(i).click(); await p.waitForTimeout(40); bus.push(await p.evaluate(() => globalThis.__notes.busListeners ?? 0)); }
    await p.locator(".body").fill("x1"); await p.keyboard.press("Control+s"); await p.waitForFunction(() => T.t300.size || T.fired300); const armed = await p.evaluate(() => T.t300.size);
    await p.locator(".open").nth(0).click(); await p.waitForTimeout(60); const afterSwitch = await p.evaluate(() => [T.t300.size, T.fired300]);
    const polls = await p.evaluate(() => T.i1000.size);
    await p.evaluate(() => window.__dispose()); await p.waitForTimeout(40); const t0 = await p.evaluate(() => T.ticks); await p.waitForTimeout(1300);
    console.log(id, mode, JSON.stringify({ busWhileSwitching: bus, armed, "pending,fired after switch": afterSwitch, pollsLive: polls, afterDispose: await p.evaluate(t0 => ({ bus: globalThis.__notes.busListeners, t300: T.t300.size, polls: T.i1000.size, ticks: T.ticks - t0 }), t0), problems: r.problems.length }));
  } finally { u.undo(); await r.close(); } }
await h.closeBrowser(); process.exit(0);
