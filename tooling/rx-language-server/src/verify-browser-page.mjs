// The page half of `rx-verify-browser` (src/verify-browser.js): bundled with the JS module under test, its
// `.browser.mjs` probe and the module's own Solid, and run in Chromium. The resources a page can leave running —
// event listeners on any EventTarget (a MediaQueryList included), legacy `MediaQueryList.addListener`, timeouts,
// intervals, animation frames, idle callbacks and observers — are counted from before any script runs
// (`INSTRUMENT`, an init script), so a host that forgets one is caught whatever it registered it on.
//
// The probe controls setup and stimulus (`exercise(invoke, h)`); only this runner decides what the observations
// answer, from the declaration's own callback positions (`meta.cbs`):
//  - a `handler` called during the call that registered it (MO-10g), or inside a computation, is a mismatch;
//  - a `handler` the exercise never saw delivered, or a `tracked` callback never seen inside a computation, leaves
//    that position unanswered (unverified), never ok;
//  - after the exercise, every root it made is disposed; a resource still live that the exercise added is a mismatch
//    ("survived cleanup"), and so is a callback called after that point, while `late` stimuli are replayed through the
//    real browser (a key press, a colour-scheme change);
//  - a `ref` result must be an accessor (`fields`);
//  - an `instantiates` row with no callbacks is also called twice under one owner (09 MO-10a): it may not add a
//    global, and what it registered must be gone once the owner is disposed.
export const INSTRUMENT = String.raw`(() => {
  const live = new Set();
  const label = r => r.kind + " " + r.desc;
  window.__rxLive = { list: () => [...live], label };
  const cap = o => typeof o === "boolean" ? o : !!(o && o.capture);
  const ET = EventTarget.prototype, add = ET.addEventListener, rem = ET.removeEventListener;
  const regs = [];
  const name = t => t === window ? "window" : t === document ? "document" : (t && t.constructor && t.constructor.name) + (t && t.media ? "(" + t.media + ")" : "");
  function drop(r) { const i = regs.indexOf(r); if (i >= 0) regs.splice(i, 1); live.delete(r); }
  ET.addEventListener = function (type, fn, o) {
    if (fn && !regs.some(r => r.target === this && r.type === type && r.fn === fn && r.capture === cap(o))) {
      const r = { kind: "listener", desc: name(this) + " " + type, target: this, type, fn, capture: cap(o) };
      regs.push(r); live.add(r);
      if (o && o.signal) { if (o.signal.aborted) drop(r); else add.call(o.signal, "abort", () => drop(r)); }
      if (o && o.once) add.call(this, type, () => drop(r), { capture: cap(o), once: true });
    }
    return add.call(this, type, fn, o);
  };
  ET.removeEventListener = function (type, fn, o) {
    const r = regs.find(x => x.target === this && x.type === type && x.fn === fn && x.capture === cap(o));
    if (r) drop(r);
    return rem.call(this, type, fn, o);
  };
  if (window.MediaQueryList) {
    const M = MediaQueryList.prototype, al = M.addListener, rl = M.removeListener;
    M.addListener = function (fn) { if (fn && !regs.some(r => r.target === this && r.legacy && r.fn === fn)) { const r = { kind: "listener", desc: name(this) + " change (addListener)", target: this, legacy: true, fn }; regs.push(r); live.add(r); } return al.call(this, fn); };
    M.removeListener = function (fn) { const r = regs.find(x => x.target === this && x.legacy && x.fn === fn); if (r) drop(r); return rl.call(this, fn); };
  }
  const timers = new Map();
  for (const [set, clear, kind, repeat] of [["setTimeout", "clearTimeout", "timeout", false], ["setInterval", "clearInterval", "interval", true], ["requestAnimationFrame", "cancelAnimationFrame", "frame", false], ["requestIdleCallback", "cancelIdleCallback", "idle callback", false]]) {
    const s = window[set], c = window[clear];
    if (!s) continue;
    const ids = new Map();
    window[set] = function (fn, ...rest) {
      const r = { kind, desc: "" };
      const id = s.call(window, typeof fn === "function" ? function (...a) { if (!repeat) live.delete(r); return fn.apply(this, a); } : fn, ...rest);
      r.desc = "#" + id; ids.set(id, r); live.add(r);
      return id;
    };
    window[clear] = function (id) { const r = ids.get(id); if (r) { live.delete(r); ids.delete(id); } return c.call(window, id); };
  }
  for (const O of ["ResizeObserver", "IntersectionObserver", "MutationObserver", "PerformanceObserver"]) {
    const C = window[O];
    if (!C) continue;
    window[O] = class extends C {
      constructor(...a) { super(...a); this.__rx = new Map(); }
      observe(t, ...a) { if (!this.__rx.has(t)) { const r = { kind: "observer", desc: O }; this.__rx.set(t, r); live.add(r); } return super.observe(t, ...a); }
      unobserve(t) { const r = this.__rx.get(t); if (r) { live.delete(r); this.__rx.delete(t); } return super.unobserve(t); }
      disconnect() { for (const r of this.__rx.values()) live.delete(r); this.__rx.clear(); return super.disconnect(); }
    };
  }
})();`;

export function install(solid, lib, probes) {
  const frame = () => new Promise(r => requestAnimationFrame.call(window, () => r()));
  const settle = async () => { await Promise.resolve(); await frame(); await frame(); await new Promise(r => setTimeout(r, 0)); };
  const labels = () => new Set(window.__rxLive.list());

  window.__rxNames = () => Object.keys(probes);
  window.__rxRun = async (name, meta) => {
    const out = [];
    const fail = what => out.push({ line: meta.line, ob: meta.ob, status: "fail", what: name + ": " + what });
    const p = probes[name], fn = lib[name];
    if (!p || typeof p.exercise !== "function") return [{ line: meta.line, status: "unverified", ob: "exists", what: name + ": no browser exercise" }];
    if (typeof fn !== "function") { fail("not exported as a function"); return out; }
    const roots = new Set();
    const h = {
      solid, frame, settle,
      host: (action, ...args) => window.__rxHost(action, ...args),
      root(f) { return solid.createRoot(d => { const stop = () => { if (roots.delete(stop)) d(); }; roots.add(stop); return f(stop); }); },
      wait: ms => new Promise(r => setTimeout(r, ms)),
      assert(ok, what) { if (!ok) throw new Error(what); },
      read(r) { let v; solid.createRoot(d => { solid.createRenderEffect(() => r(), x => { v = x; }); d(); }); return v; },
    };
    const problems = [], seen = new Map(), results = [];
    let phase = "idle", cleaned = false;
    const wrap = (c, f) => function (...a) {
      const tracking = !!solid.getObserver();
      const st = seen.get(c.name) ?? { calls: 0, tracked: 0, later: 0 };
      seen.set(c.name, st); st.calls++; if (tracking) st.tracked++;
      if (phase !== "call") st.later++;
      if (cleaned) problems.push("callback " + c.name + " called after cleanup");
      if (c.handler && tracking) problems.push("handler " + c.name + " called inside tracking (MO-10g)");
      if (c.handler && phase === "call") problems.push("handler " + c.name + " called synchronously during the call (MO-10g)");
      return f.apply(this, a);
    };
    function invoke(...args) {
      for (const c of meta.cbs) {
        const at = args[c.index];
        if (c.field) { if (at && typeof at[c.field] === "function") args[c.index] = Object.assign(Object.create(Object.getPrototypeOf(at)), at, { [c.field]: wrap(c, at[c.field]) }); }
        else if (typeof at === "function") args[c.index] = wrap(c, at);
      }
      const outer = phase; phase = "call";
      try { const v = fn(...args); results.push(v); return v; } finally { phase = outer === "call" ? "call" : "later"; }
    }
    // MO-10a, before anything else ran in this page
    if (meta.instantiates && !meta.cbs.length && !meta.holdsCleanup && (p.args || !meta.required)) {
      const g0 = new Set(Object.getOwnPropertyNames(window)), live0 = labels();
      let threw;
      h.root(stop => { try { const a = p.args ? p.args() : []; fn(...a); fn(...(p.args ? p.args() : [])); } catch (e) { threw = e; } stop(); });
      await settle();
      if (threw) { fail("threw when instantiated under an owner: " + (threw && threw.message)); return out; }
      const g = Object.getOwnPropertyNames(window).filter(k => !g0.has(k) && !k.startsWith("__rx"));
      if (g.length) { fail("instantiates, but it added the global(s) " + g.join(", ") + " (09 MO-10a)"); return out; }
      const left = [...window.__rxLive.list()].filter(r => !live0.has(r));
      if (left.length) { fail("instantiates, but " + left.map(window.__rxLive.label).join(", ") + " survived its owner (09 MO-10a)"); return out; }
      out.push({ line: meta.line, ob: ["exists"], status: "ok", what: name + ": instantiated twice under an owner in Chromium; no global added, nothing left running after disposal" });
    }
    const live0 = labels();
    try {
      phase = "later";
      await p.exercise(invoke, h);
    } catch (e) {
      fail("exercise failed: " + (e && e.message || String(e)));
      for (const stop of [...roots]) stop();
      return out;
    }
    for (const stop of [...roots]) stop();
    await settle();
    const left = [...window.__rxLive.list()].filter(r => !live0.has(r));
    if (left.length) problems.push(left.map(window.__rxLive.label).join(", ") + " survived cleanup");
    cleaned = true;
    for (const step of p.late ?? []) { await h.host(...step); await settle(); }
    await h.wait(20);
    // the probe's own observations after cleanup and the late events (a shortcut that still fired, a stream still read)
    if (p.after) try { await p.after(h); } catch (e) { problems.push("after cleanup: " + (e && e.message || String(e))); }
    if (meta.ref) for (const v of results) if (typeof v !== "function") problems.push("its `ref` result is not an accessor");
    if (!results.length) problems.push("the exercise never called it");
    if (problems.length) { fail([...new Set(problems)].join("; ")); return out; }
    const answered = ["exists"], open = [];
    for (const c of meta.cbs) {
      const st = seen.get(c.name);
      if (c.handler ? st && st.later > 0 : c.tracked ? st && st.tracked > 0 : st && st.calls > 0) answered.push("callbacks:" + c.name);
      else open.push(c.name);
    }
    if (meta.ref && p.fields) answered.push("fields");
    out.push({ line: meta.line, ob: answered, status: "ok", what: name + ": in Chromium, " + (p.what ?? "exercised") +
      (meta.cbs.length ? "; callbacks " + meta.cbs.filter(c => !open.includes(c.name)).map(c => c.name + (c.handler ? " delivered later, outside tracking" : c.tracked ? " called inside tracking" : " called")).join(", ") : "") +
      "; nothing left running after cleanup" + ((p.late ?? []).length ? ", no delivery on late events" : "") });
    if (open.length) out.push({ line: meta.line, ob: open.map(n => "callbacks:" + n), status: "unverified", what: name + ": the browser exercise did not establish callback placement for " + open.join(", ") });
    return out;
  };
}
