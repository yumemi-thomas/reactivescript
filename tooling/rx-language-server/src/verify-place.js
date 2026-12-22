// rx-verify's placement and draft checks (09 MO-11r, MO-10i): the rows that say where a library renders the components a
// program gives it, and which callback parameters are its drafts, checked by running the library.
//
// Placement needs a scene: the probe file (`lib.probe.mjs`) exports `scene(lib, h)`, which builds a small app from `lib`
// (the module's exports, instrumented) and returns a view to mount (`() => h.s.createComponent(lib.RouterProvider, …)`).
// `h.component(name, inner?)` makes a component that records where it renders; give those to the library where a program
// would give its own. Every recording component, and every JS component a row names (a made component, a component whose
// prop renders what a value carries, an outlet), provides the chain of recording ids above it through one context, so
// where a component renders is read the way Solid itself finds a context: up its owners. Then each row is checked:
//   - a fn handing back a Component: what it was given renders inside the made component;
//   - `renders`: inside the component that called the fn;   `renders(root, …)`: not inside it;
//   - `renders(later)`: inside a JS component whose prop is declared `renders T`;
//   - `nests(children in component)`: each entry's component inside its record's component;
//   - `nests(component under parent)`: each value's component inside its parent value's component, at an `outlet`.
// A row whose components the scene never renders is not verified, and says so. `draft` rows need no scene: the fn is
// called (with the probe's `args`, else `{}`), and a draft callback must be handed an object whose writes the library keeps.

/** The placement rows and draft rows of a `.d.rx`, per declaration line. */
function rowsOf(text) {
  const fns = [], comps = [];
  text.split("\n").forEach((l0, i) => {
    const l = l0.replace(/\/\/.*$/, "");
    let m;
    if ((m = /^\s*export\s+(?:server\s+|client\s+)?(?:pure\s+)?fn\s+([A-Za-z_$][\w$]*)/.exec(l))) {
      const nestsIn = /\bnests\(\s*([\w$]+)\s+in\s+([\w$]+)\s*\)/.exec(l), nestsUnder = /\bnests\(\s*([\w$]+)\s+under\s+([\w$]+)\s*\)/.exec(l);
      const mode = /\brenders\(\s*later\s*\)/.test(l) ? "later" : /\brenders\(\s*root\b/.test(l) ? "root" : /\brenders\b(?!\s*\()/.test(l.replace(/:\s*renders\s/g, "")) ? "here" : /\)\s*:\s*Component\b/.test(l) ? "factory" : null;
      // draft callbacks: in a parameter (`(update: (draft s: T) => …)`) or in a function part of a tuple result
      const draftPart = (() => { const r = /\)\s*:\s*\[(.*)\]\s*(?:$|\b(?:uses|provides|renders|nests|instantiates)\b)/.exec(l); if (!r) return -1; let d = 0, from = 0, idx = 0; const t = r[1]; for (let j = 0; j <= t.length; j++) { const c = t[j]; if (j === t.length || (c === "," && d === 0)) { if (/\(\s*draft\s+[\w$]/.test(t.slice(from, j))) return idx; idx++; from = j + 1; } else if ("([{<".includes(c)) d++; else if (")]}".includes(c) || (c === ">" && t[j - 1] !== "=")) d--; } return -1; })();
      if (mode || nestsIn || nestsUnder || draftPart >= 0) fns.push({ name: m[1], line: i + 1, mode, nestsIn: nestsIn && { kids: nestsIn[1], inside: nestsIn[2] }, nestsUnder: nestsUnder && { inside: nestsUnder[1], parent: nestsUnder[2] }, draftPart });
    } else if ((m = /^\s*export\s+component\s+([A-Za-z_$][\w$.]*)\s*\(/.exec(l))) {
      const carried = [...l.matchAll(/([\w$]+)\??\s*:\s*renders\s/g)].map(x => x[1]);
      comps.push({ name: m[1], line: i + 1, outlet: /\boutlet\b/.test(l.slice(l.lastIndexOf(")"))), carried });
    }
  });
  return { fns, comps };
}

/** Walk a value for the recording components in it (records, arrays; a cycle or depth stops it). */
function componentsIn(v, known, out = new Set(), seen = new Set(), depth = 0) {
  if (typeof v === "function" && known.has(v)) { out.add(known.get(v)); return out; }
  if (!v || typeof v !== "object" || seen.has(v) || depth > 6) return out;
  seen.add(v);
  for (const x of Array.isArray(v) ? v : Object.values(v)) componentsIn(x, known, out, seen, depth + 1);
  return out;
}

async function verifyPlacement({ text, mod, probeMod, dir, resolve }) {
  const { fns, comps } = rowsOf(text);
  const out = [];
  if (!fns.length && !comps.some(c => c.outlet || c.carried.length)) return out;
  const s = await import(resolve("solid-js"));
  // drafts first: they need no scene
  for (const f of fns.filter(f => f.draftPart >= 0)) {
    const fn = mod[f.name]; if (typeof fn !== "function") continue;
    const args = probeMod?.probes?.[f.name]?.args?.() ?? [{}];
    let seen, kept = false, err = null;
    s.createRoot(dispose => {
      try {
        const r = fn(...args); const setter = Array.isArray(r) ? r[f.draftPart] : undefined;
        if (typeof setter !== "function") throw new Error(`its result's part ${f.draftPart} is not a function`);
        setter(d => { seen = d; if (d && typeof d === "object") d.__rxVerifyDraft = 1; });
        s.flush?.();
        const store = r.find((x, i) => i !== f.draftPart && x && typeof x === "object");
        kept = store ? store.__rxVerifyDraft === 1 : true;
      } catch (e) { err = e; }
      dispose();
    });
    out.push(err ? { line: f.line, ob: "draft", status: "unverified", what: `${f.name}: draft not run (${String(err.message ?? err).slice(0, 60)}); give its arguments in a probe` }
      : !seen || typeof seen !== "object" ? { line: f.line, ob: "draft", status: "fail", what: `${f.name}: declared a draft callback, but the callback is handed ${seen === undefined ? "nothing" : typeof seen}, not an object to change (MO-10i)` }
      : !kept ? { line: f.line, ob: "draft", status: "fail", what: `${f.name}: declared a draft callback, but a write to what it is handed is not kept (MO-10i)` }
      : { line: f.line, ob: "draft", status: "ok", what: `${f.name}: draft holds: its callback is handed an object, and a write to it is kept` });
  }
  const placing = fns.filter(f => f.mode || f.nestsIn || f.nestsUnder);
  const siteComps = comps.filter(c => c.outlet || c.carried.length);
  if (!placing.length && !siteComps.length) return out;
  if (process.env.RXV_DEBUG) require("node:fs").writeSync(2, "[rx-verify] scene\n");
  if (typeof probeMod?.scene !== "function") {
    for (const f of placing) out.push({ line: f.line, status: "unverified", what: `${f.name}: where it renders what it is given is not run: give a scene in the probe (scene(lib, h))` });
    for (const c of siteComps) out.push({ line: c.line, status: "unverified", what: `${c.name}: ${c.outlet ? "outlet" : "renders"} not run: give a scene in the probe` });
    return out;
  }
  // the instrumentation: one context carries the chain of recording ids above wherever something renders
  const MARK = s.createContext(null);
  const chains = new Map();   // recording id → the chain of ids above it, as rendered (the last render)
  const known = new Map();    // recording component → its name
  let seq = 0;
  const mark = (id, render) => props => { const chain = [...(s.useContext(MARK) ?? []), id]; chains.set(id, chain); return s.createComponent(MARK, { value: chain, get children() { return render(props); } }); };
  const h = { s, component: (name, inner) => { const C = mark(name, props => inner ? inner(props) : null); known.set(C, name); return C; } };
  const calls = [];           // { fn, args, result, caller (the chain where it was called), made (a made component's id) }
  const sites = new Map();    // JS component name → the recording ids of its renders (outlet, renders-prop components)
  const lib = new Proxy(mod, { get(t, k) {
    const v = t[k]; if (typeof k !== "string" || typeof v !== "function") return v;
    const site = siteComps.find(c => c.name === k);
    if (site) return mark(`${k}#site`, props => { sites.set(k, [...new Set([...(sites.get(k) ?? []), `${k}#site`])]); return s.createComponent(v, props); });
    const f = placing.find(x => x.name === k);
    if (!f) return v;
    return (...args) => {
      const rec = { fn: k, row: f, args, caller: [...(s.useContext(MARK) ?? [])] };
      let result = v(...args);
      if (f.mode === "factory" && typeof result === "function") { const id = `${k}#made${++seq}`; const made = result; rec.made = id; result = mark(id, props => s.createComponent(made, props)); }
      rec.result = result; calls.push(rec); return result;
    };
  } });
  // members (`Dialog.Trigger`) of an object a row names
  for (const c of siteComps.filter(c => c.name.includes("."))) { const [o, p] = c.name.split("."); if (mod[o]?.[p]) { /* reached through lib[o][p]: not instrumented here */ } }
  let dispose = () => {}, renderError = null;
  try {
    const view = await probeMod.scene(lib, h);
    if (typeof document !== "undefined" && document.body) {
      const web = await import(resolve("@solidjs/web"));
      const el = document.createElement("div"); document.body.appendChild(el);
      dispose = web.render(view, el);
    } else {
      const { createRenderer } = await import(resolve("@solidjs/universal"));
      const n = { createElement: t => ({ t, c: [] }), createTextNode: x => ({ x }), replaceText: (a, v) => { a.x = v; }, isTextNode: a => "x" in a, setProperty() {}, insertNode: (p, a) => { (p.c ??= []).push(a); a.p = p; }, removeNode: (p, a) => { p.c = (p.c ?? []).filter(y => y !== a); }, getParentNode: a => a.p, getFirstChild: a => a.c?.[0], getNextSibling: () => undefined };
      dispose = createRenderer(n).render(view, { t: "root", c: [] });
    }
  } catch (e) { renderError = e; }
  for (let i = 0; i < 40; i++) { s.flush?.(); await new Promise(r => setTimeout(r, 15)); }
  if (probeMod.act) { try { await probeMod.act(lib, h); } catch {} for (let i = 0; i < 40; i++) { s.flush?.(); await new Promise(r => setTimeout(r, 15)); } }
  if (renderError) {
    for (const f of placing) out.push({ line: f.line, status: "unverified", what: `${f.name}: the scene threw as it rendered (${String(renderError.message ?? renderError).slice(0, 60)})` });
    dispose(); return out;
  }
  const rendered = name => chains.get(name);
  const under = (name, id) => !!rendered(name)?.slice(0, -1).includes(id);
  const valueOf = rec => rec.result;
  for (const f of placing) {
    const recs = calls.filter(r => r.fn === f.name);
    if (!recs.length) { out.push({ line: f.line, status: "unverified", what: `${f.name}: the scene does not call it` }); continue; }
    const bad = [], good = [], unseen = new Set();
    for (const r of recs) {
      const given = [...componentsIn(r.args, known)];
      // nests(component under parent): each value's component inside its parent value's component, at an outlet
      if (f.nestsUnder) {
        const a = r.args.find(x => x && typeof x === "object" && f.nestsUnder.inside in x);
        const child = a && known.get(a[f.nestsUnder.inside]);
        let pv = a?.[f.nestsUnder.parent]; if (typeof pv === "function") { try { pv = pv(); } catch { pv = undefined; } }
        const pr = calls.find(x => valueOf(x) === pv);
        const pa = pr?.args.find(x => x && typeof x === "object" && f.nestsUnder.inside in x);
        const parent = pa && known.get(pa[f.nestsUnder.inside]);
        if (child && parent) {
          if (!rendered(child)) unseen.add(child);
          else if (!under(child, parent)) bad.push(`${child} renders outside its parent's ${parent}`);
          else { const outlets = siteComps.filter(c => c.outlet).map(c => `${c.name}#site`); const ch = rendered(child); const pi = ch.indexOf(parent); if (outlets.length && !ch.slice(pi + 1).some(id => outlets.includes(id))) bad.push(`${child} renders inside ${parent}, but not at an outlet`); else good.push(`${child} inside ${parent}${outlets.length ? ", at its outlet" : ""}`); }
        }
      }
      // nests(children in component): each entry's component inside its record's component
      if (f.nestsIn) {
        const walk = v => { if (!v || typeof v !== "object") return; if (Array.isArray(v)) return v.forEach(walk); const host = known.get(v[f.nestsIn.inside]); if (host) for (const k of [].concat(v[f.nestsIn.kids] ?? [])) { const kid = k && known.get(k[f.nestsIn.inside]); if (kid) { if (!rendered(kid)) unseen.add(kid); else if (under(kid, host)) good.push(`${kid} inside ${host}`); else bad.push(`${kid} renders outside ${host}`); } } Object.values(v).forEach(x => typeof x === "object" && walk(x)); };
        r.args.forEach(walk);
      }
      for (const c of given) {
        if (!rendered(c)) { unseen.add(c); continue; }
        if (f.mode === "factory" && r.made) { if (!under(c, r.made)) bad.push(`${c} renders outside the component ${f.name} made`); else good.push(`${c} inside the made component`); }
        if (f.mode === "here" && r.caller.length) { if (!under(c, r.caller[r.caller.length - 1])) bad.push(`${c} renders outside where ${f.name} was called`); else good.push(`${c} where it was called`); }
        if (f.mode === "root" && r.caller.length) { if (under(c, r.caller[r.caller.length - 1])) bad.push(`${c} renders inside where ${f.name} was called, not under a root of the library's own`); else good.push(`${c} under a root of its own`); }
        if (f.mode === "later") { const ids = siteComps.filter(sc => sc.carried.length).map(sc => `${sc.name}#site`); if (!ids.some(id => under(c, id))) bad.push(`${c} renders outside every component whose prop renders what a value carries`); else good.push(`${c} inside ${rendered(c).find(id => ids.includes(id)).replace("#site", "")}`); }
      }
    }
    if (bad.length) out.push({ line: f.line, status: "fail", what: `${f.name}: ${[...new Set(bad)].join("; ")}` });
    else if (good.length) out.push({ line: f.line, status: "ok", what: `${f.name}: placement holds: ${[...new Set(good)].slice(0, 4).join("; ")}${unseen.size ? ` (not rendered by the scene: ${[...unseen].join(", ")})` : ""}` });
    else out.push({ line: f.line, status: "unverified", what: `${f.name}: the scene renders none of what it gives it${unseen.size ? ` (${[...unseen].join(", ")})` : ""}` });
  }
  for (const c of siteComps) {
    const ids = sites.get(c.name);
    out.push(ids ? { line: c.line, status: "ok", what: `${c.name}: rendered by the scene, its ${c.outlet ? "outlet" : "renders prop"} checked with the rows above` } : { line: c.line, status: "unverified", what: `${c.name}: the scene does not render it` });
  }
  dispose();
  return out;
}

/** Render `view` (the browser build when there is a document, as with --dom; else a universal renderer); what it threw
 *  or warned while rendering, synchronously. */
async function renderOnce(view, resolve) {
  const s = await import(resolve("solid-js"));
  const warned = [], saved = [console.warn, console.error];
  console.warn = console.error = (...a) => { warned.push(a.map(String).join(" ")); };
  let error = null, dispose = () => {};
  try {
    const wrapped = () => s.createComponent(s.Errored, { fallback: e => { error ??= typeof e === "function" ? e() : e; return null; }, get children() { return view(); } });
    if (typeof document !== "undefined" && document.body) { const web = await import(resolve("@solidjs/web")); const el = document.createElement("div"); document.body.appendChild(el); dispose = web.render(wrapped, el); }
    else { const { createRenderer } = await import(resolve("@solidjs/universal")); const n = { createElement: t => ({ t, c: [] }), createTextNode: x => ({ x }), replaceText: (a, v) => { a.x = v; }, isTextNode: a => "x" in a, setProperty() {}, insertNode: (p, a) => { (p.c ??= []).push(a); a.p = p; }, removeNode: (p, a) => { p.c = (p.c ?? []).filter(y => y !== a); }, getParentNode: a => a.p, getFirstChild: a => a.c?.[0], getNextSibling: () => undefined }; dispose = createRenderer(n).render(wrapped, { t: "root", c: [] }); }
    // flushed synchronously and disposed before yielding: a context a component reads, it reads as it renders, and a
    // component left mounted with nothing above it can keep scheduling work (TanStack's Outlet with no router does)
    for (let i = 0; i < 5; i++) s.flush?.();
  } catch (e) { error ??= e; }
  finally { try { dispose(); } catch {} [console.warn, console.error] = saved; }
  return { error, warned };
}

/** MO-12b for a component (a kit's compound part, `Dialog.Trigger … uses(dialog)`): rendered alone it must fail or warn,
 *  and rendered inside a component of the same file that provides what it uses, it must not. Props come from the probe
 *  (`probes["Dialog.Trigger"].props()`), else none; `probes[Provider].around(children, s)` renders it inside the provider
 *  where its children prop would not reach (a router renders its routes, not its children). */
async function verifyComponentUses({ comps, at, probeMod, resolve }) {
  const out = [];
  const s = await import(resolve("solid-js"));
  const propsOf = n => probeMod?.probes?.[n]?.props?.() ?? {};
  for (const c of comps.filter(c => c.usesNames?.length)) { if (process.env.RXV_DEBUG) require("node:fs").writeSync(2, `[rx-verify] uses of ${c.name}\n`);
    const C = at(c.name); if (typeof C !== "function") continue;
    const alone = await renderOnce(() => s.createComponent(C, propsOf(c.name)), resolve);
    if (!alone.error && !alone.warned.length) { out.push({ line: c.line, status: "fail", what: `${c.name}: declared uses(${c.usesNames.join(", ")}), but rendered with no provider it neither fails nor warns` }); continue; }
    const prov = comps.find(p => p !== c && p.providesNames?.length && c.usesNames.every(u => p.providesNames.includes(u)) && typeof at(p.name) === "function");
    if (!prov) { out.push({ line: c.line, status: "ok", what: `${c.name}: uses(…) holds: rendered with no provider it ${alone.error ? "fails" : "warns"} (no provider in this file to render it under)` }); continue; }
    const P = at(prov.name);
    // inside it: as its children, or as the probe says (`probes.RouterProvider.around(children, s)`, for a provider that
    // renders something else than its children: a router renders its routes)
    const around = probeMod?.probes?.[prov.name]?.around;
    const part = () => s.createComponent(C, propsOf(c.name));
    const inside = await renderOnce(() => around ? around(part, s) : s.createComponent(P, Object.defineProperty({ ...propsOf(prov.name) }, "children", { get: part, enumerable: true })), resolve);
    out.push(inside.error ? { line: c.line, status: "fail", what: `${c.name}: inside ${prov.name}, which declares provides(${prov.providesNames.join(", ")}), it still fails (${String(inside.error.message ?? inside.error).slice(0, 50)})` }
      : { line: c.line, status: "ok", what: `${c.name}: uses(…) holds: it ${alone.error ? "fails" : "warns"} alone and renders inside ${prov.name}` });
  }
  return out;
}

/** MO-10g: a closure passed where a fn's declaration types a parameter as a function (or a record parameter's field) is
 *  checked as a handler: imperative scope, untracked. Running the fn with the probe's arguments, each such callback is
 *  wrapped in a spy; the probe's `run(result)` or `act(result)` makes the library call it (a debounce's returned fn, a
 *  mutation's mutate). A callback the library calls inside a computation (Solid's `getObserver()` is set) is a mismatch:
 *  its reads would track and its writes land in owned scope. One it calls outside one holds; one it never calls is not
 *  verified. */
async function verifyCallbacks({ fns, at, probeMod, resolve, mount }) {
  const out = [];
  const gc = collector();
  const s = await import(resolve);
  for (const f of fns) {
    const fn = at(f.name); const probe = probeMod?.probes?.[f.name];
    if (typeof fn !== "function") continue;
    if (!probe?.args) { out.push({ line: f.line, ob: f.cbs.map(c => `callbacks:${c.name}`), status: "unverified", what: `${f.name}: callback${f.cbs.length > 1 ? "s" : ""} ${f.cbs.map(c => c.name).join(", ")} not run: give its arguments in a probe` }); continue; }
    const seen = new Map(f.cbs.map(c => [c.name, { calls: 0, tracked: 0, during: 0 }]));
    // AC-1h, MO-10g (2026-12-13): a `handler` is called later, from the library's own event — not synchronously inside the
    // call that hands it over, where its writes would join the caller's change
    let inCall = 0;
    const spy = (c, g) => typeof g !== "function" ? g : function (...a) {
      const st = seen.get(c.name);
      st.calls++;
      if (s.getObserver?.()) st.tracked++;
      if (inCall) st.during++;
      return Reflect.apply(g, this, a);
    };
    const called = function (...a) { inCall++; try { return Reflect.apply(fn, this, a); } finally { inCall--; } };
    // Copy only the path being instrumented. Do not evaluate getters or
    // mutate a fixture reused by another probe. Wildcards remain unverified.
    function wrapRec(cs, value) {
      if (!value || typeof value !== "object") return value;
      const groups = new Map();
      for (const c of cs) {
        const [key, ...rest] = c.path ?? [c.field];
        if (key === undefined) continue;
        if (key === "*" || key === "**") continue;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push({ ...c, path: rest });
      }
      const props = Object.getOwnPropertyDescriptors(value);
      for (const [key, children] of groups) {
        if (!Object.hasOwn(props, key) || !("value" in props[key])) continue;
        const direct = children.find(c => !c.path.length);
        const current = props[key].value;
        props[key].value = direct ? spy(direct, current) : wrapRec(children, current);
      }
      return Object.defineProperties(Array.isArray(value) ? [] : Object.create(Object.getPrototypeOf(value)), props);
    }
    let args = probe.args().slice();
    // O-4a: each callback passed directly, held weakly — still reachable once the call, its result and its owner are
    // gone, the library keeps it
    const held = new Map();
    const byIndex = new Map(); for (const c of f.cbs) byIndex.set(c.index, [...byIndex.get(c.index) ?? [], c]);
    for (const [i, cs] of byIndex) {
      const direct = cs.find(c => !c.field);
      const wrap = value => {
        if (!(direct && typeof value === "function")) return wrapRec(cs, value);
        const w = spy(direct, value);
        if (!direct.ref && gc) held.set(direct.name, new WeakRef(w));
        return w;
      };
      const actual = args[i];
      // Reading an accessor alone is not evidence that its result was called.
      if (cs[0].ref) {
        if (typeof actual === "function") args[i] = () => wrap(actual());
      } else args[i] = wrap(actual);
    }
    // under the probe's providers and an errored boundary, as a hook is mounted; then its run and act, and time for what
    // the library schedules (a fetch's callback, a debounce)
    const settle = async () => { for (let i = 0; i < 10; i++) { s.flush?.(); await new Promise(r => setTimeout(r, 20)); } };
    const m = await mount(called, args, async r => { await settle(); if (probe.run) await probe.run(r); if (probe.act) await probe.act(r); await settle(); });
    args = null;
    const err = m.renderError ?? m.boundary ?? m.runError;
    if (held.size && !m.renderError) {
      await settle(); await gc();
      for (const [name, ref] of held) {
        const kept = ref.deref() !== undefined, declared = (f.keeps ?? []).includes(name);
        out.push({ ob: "keeps", line: f.line, ...(kept
          ? declared ? { status: "ok", what: `${f.name}: keeps(${name}) holds: the library still holds ${name} after the call, once its result and its owner are gone (O-4a)` }
            : { status: "fail", what: `${f.name}: the library keeps ${name} after the call (still reachable once its result and its owner are gone): declare keeps(${name}), so a closure over a shorter-lived region is refused there (O-4a)` }
          : declared ? { status: "ok", what: `${f.name}: keeps(${name}) is declared; under the probe the library let it go (stricter than needed)` }
            : { status: "ok", what: `${f.name}: ${name} is not kept: once the call, its result and its owner are gone, it is collected (O-4a)` }) });
      }
    }
    for (const c of f.cbs) {
      const st = seen.get(c.name);
      const ob = `callbacks:${c.name}`;   // RFC 29: each position its own claim
      const push = r => out.push({ ob, ...r });
      // Delivery before an aborted mount or failed assertion is only partial evidence.
      // A hook missing its provider may never run, so keep that case unverified.
      if (m.runError || (st.calls && err)) {
        const failure = m.runError ?? err;
        push({ line: f.line, status: "fail", what: `${f.name}: callback probe failed: ${String(failure.message ?? failure)}` });
        continue;
      }
      if (c.tracked) { push(st.tracked ? { line: f.line, status: "ok", what: `${f.name}: ${c.name} is tracked, as declared: the library calls it inside a computation (MO-10j)` }
        : st.calls ? { line: f.line, status: "ok", what: `${f.name}: ${c.name} is declared tracked, but the library calls it outside tracking: a handler would do (stricter than needed)` }
        : { line: f.line, status: "unverified", what: `${f.name}: callback ${c.name} never called by the probe: give an act that makes the library call it` }); continue; }
      const never = { line: f.line, status: "unverified", what: `${f.name}: callback ${c.name} never called by the probe${err ? ` (it threw: ${String(err.message ?? err).slice(0, 40)})` : ""}: give an act that makes the library call it` };
      const field = c.field ?? c.name.split(".").pop();
      if (c.handler) { push(st.tracked ? { line: f.line, status: "fail", what: `${f.name}: ${c.name} is declared handler, but the library calls it inside a computation (tracked): a closure there would have its reads tracked by the library and its writes refused by Solid: drop \`handler\`, or write \`${field}: tracked (…) => …\` (MO-10j)` }
        : st.during ? { line: f.line, status: "fail", what: `${f.name}: ${c.name} is declared handler, but the library calls it synchronously during the call that hands it over: its writes would join the caller's change, which may be held (AC-1h) — drop \`handler\` (a function it calls now is pure), or make the library call it later` }
        : st.calls ? { line: f.line, status: "ok", what: `${f.name}: callback ${c.name} holds: the library calls it outside tracking, as a handler` } : never); continue; }
      // MO-10g (revised): an unmarked function type is pure, which holds however the library calls it
      push(st.tracked ? { line: f.line, status: "ok", what: `${f.name}: ${c.name} is pure, as declared; the library calls it inside a computation, which \`tracked\` would say (MO-10j)` }
        : st.calls ? { line: f.line, status: "ok", what: `${f.name}: ${c.name} is pure, as declared; the library calls it outside tracking, so \`handler\` would let a closure there write (MO-10g)` } : never);
    }
  }
  return out;
}

/** A full garbage collection, run a few times with turns of the event loop between, or null where none can be had. */
function collector() {
  let gc = globalThis.gc;
  if (typeof gc !== "function") {
    try { require("node:v8").setFlagsFromString("--expose-gc"); gc = require("node:vm").runInNewContext("gc"); } catch { return null; }
  }
  return async () => { for (let i = 0; i < 4; i++) { gc(); await new Promise(r => setTimeout(r, 0)); } };
}

/** provides(c) through a part (RFC 28): `alone` — rendered with no provider it fails or warns; `inside` — the error it
 *  still throws under the provider (`wrap(children, solid)`), or null. */
async function partUnder({ part, partProps, wrap, resolve }) {
  const s = await import(resolve("solid-js"));
  const alone = await renderOnce(() => s.createComponent(part, partProps), resolve);
  const inside = await renderOnce(() => wrap(() => s.createComponent(part, partProps), s), resolve);
  return { alone: !!(alone.error || alone.warned.length), inside: inside.error ?? null };
}
/** RFC 29 (revised after review): a component's function-typed props, each its own claim (`callbacks:onPress`), checked
 *  by rendering it with the probe's props (`probes.Btn.props()`; a prop the probe does not give is a no-op), each such
 *  prop wrapped in a spy, then the probe's `act()` and time for what the component schedules. As for a fn's callbacks:
 *  a `handler` prop called inside a computation is a mismatch and called outside one holds; a `tracked` prop called
 *  inside one holds; an unmarked one (pure) holds however it is called; one never called is not verified. */
async function verifyComponentCallbacks({ comps, at, probeMod, resolve }) {
  const out = [];
  const s = await import(resolve("solid-js"));
  for (const c of comps) {
    const C = at(c.name); if (typeof C !== "function") continue;
    const probe = probeMod?.probes?.[c.name];
    const seen = new Map(c.cbs.map(cb => [cb.name, { calls: 0, tracked: 0, during: 0 }]));
    const given = probe?.props?.() ?? {};
    const props = { ...given };
    let mounting = 0;   // AC-1h: a handler prop is called from the component's own events, not as it mounts
    for (const cb of c.cbs) { const g = typeof given[cb.name] === "function" ? given[cb.name] : () => undefined; props[cb.name] = (...a) => { const st = seen.get(cb.name); st.calls++; if (s.getObserver?.()) st.tracked++; if (mounting) st.during++; return g(...a); }; }
    const warned = [], saved = [console.warn, console.error];
    console.warn = console.error = (...a) => { warned.push(a.map(String).join(" ")); };
    let error = null, dispose = () => {};
    try {
      // at the root, not under an Errored boundary: a boundary's children run inside its computation, where every call
      // would look tracked; here the component's body has no observer, and only what it runs in a computation has one
      const view = () => s.createComponent(C, props);
      if (typeof document !== "undefined" && document.body) { const web = await import(resolve("@solidjs/web")); const el = document.createElement("div"); document.body.appendChild(el); mounting++; try { dispose = web.render(view, el); } finally { mounting--; } }
      else { const { createRenderer } = await import(resolve("@solidjs/universal")); const n = { createElement: t => ({ t, c: [] }), createTextNode: x => ({ x }), replaceText: (a, v) => { a.x = v; }, isTextNode: a => "x" in a, setProperty() {}, insertNode: (p, a) => { (p.c ??= []).push(a); a.p = p; }, removeNode: (p, a) => { p.c = (p.c ?? []).filter(y => y !== a); }, getParentNode: a => a.p, getFirstChild: a => a.c?.[0], getNextSibling: () => undefined }; mounting++; try { dispose = createRenderer(n).render(view, { t: "root", c: [] }); } finally { mounting--; } }
      const settle = async () => { for (let i = 0; i < 10; i++) { s.flush?.(); await new Promise(r => setTimeout(r, 20)); } };
      await settle();
      if (probe?.act) { await probe.act(); await settle(); }
    } catch (e) { error ??= e; }
    finally { try { dispose(); } catch (e) { error ??= e; } [console.warn, console.error] = saved; }
    for (const cb of c.cbs) {
      const st = seen.get(cb.name), ob = `callbacks:${cb.name}`;
      const never = { line: c.line, ob, status: "unverified", what: `${c.name}: prop ${cb.name} never called${error ? ` (it threw: ${String(error.message ?? error).slice(0, 40)})` : ""}: give the probe's props and an act that makes the component call it` };
      if (error && st.calls) {
        out.push({ line: c.line, ob, status: "fail", what: `${c.name}: callback probe failed: ${String(error.message ?? error)}` });
        continue;
      }
      if (cb.tracked) out.push(st.tracked ? { line: c.line, ob, status: "ok", what: `${c.name}: prop ${cb.name} is tracked, as declared: the component calls it inside a computation (MO-10j)` }
        : st.calls ? { line: c.line, ob, status: "ok", what: `${c.name}: prop ${cb.name} is declared tracked, but the component calls it outside tracking: a handler would do (stricter than needed)` } : never);
      else if (cb.handler) out.push(st.tracked ? { line: c.line, ob, status: "fail", what: `${c.name}: prop ${cb.name} is declared handler, but the component calls it inside a computation (tracked): a closure there would have its reads tracked and its writes refused by Solid: drop \`handler\`, or declare it \`tracked\` (MO-10j)` }
        : st.during ? { line: c.line, ob, status: "fail", what: `${c.name}: prop ${cb.name} is declared handler, but the component calls it synchronously as it mounts: a closure there would write while the page renders — drop \`handler\`, or make the component call it from its own event (AC-1h)` }
        : st.calls ? { line: c.line, ob, status: "ok", what: `${c.name}: prop ${cb.name} holds: the component calls it outside tracking, as a handler` } : never);
      else out.push(st.calls ? { line: c.line, ob, status: "ok", what: `${c.name}: prop ${cb.name} is pure, as declared; the component calls it ${st.tracked ? "inside" : "outside"} tracking` } : never);
    }
  }
  return out;
}
/** MO-11t (2026-12-14, after review): `controls(value by change default initial)`, by running. The probe's
 *  `controls[value]` gives `given` and `other` (two values the prop may hold), `act(root)` (what a user does that makes the
 *  component change it: a click) and `read(root)` (what the component shows now). Each claim of the row is run:
 *  - given `value` and a `by` that writes nothing back, the act calls `by`, and the component still shows `given`;
 *  - given `value` and a `by` that writes back, it shows what `by` was called with;
 *  - given only `default` (when the row names one), it starts from it and the act changes what it shows itself;
 *    changing `default` after it mounted changes nothing (read once).
 *  A probe that does not say how is `unverified`: nothing about the claim was observed. So is a run that shows nothing
 *  (2026-12-15, after review): the act must ask `by` for a value other than the one given — a component that calls
 *  `onChange(false)` given `false` asked for no change, and keeping `given` proves nothing — and, written back, the
 *  component must show that other value; `given` and `other` must differ. Inconclusive is never verified. */
async function verifyControls({ comps, at, probeMod, resolve }) {
  const out = [];
  if (!comps.length) return out;
  const s = await import(resolve("solid-js"));
  const same = (a, b) => { try { return JSON.stringify(a) === JSON.stringify(b); } catch { return a === b; } };
  const settle = async () => { for (let i = 0; i < 10; i++) { s.flush?.(); await new Promise(r => setTimeout(r, 10)); } };
  // mount `props` (a getter record: reactive props are read through it), run `steps(root)`, dispose; errors are the run's
  const run = async (C, props, steps) => {
    const warned = [], saved = [console.warn, console.error];
    console.warn = console.error = (...a) => { warned.push(a.map(String).join(" ")); };
    let dispose = () => {}, error = null, root;
    try {
      const view = () => s.createComponent(C, props);
      if (typeof document !== "undefined" && document.body) { const web = await import(resolve("@solidjs/web")); root = document.createElement("div"); document.body.appendChild(root); dispose = web.render(view, root); }
      else { const { createRenderer } = await import(resolve("@solidjs/universal")); root = { t: "root", c: [] }; const n = { createElement: t => ({ t, c: [] }), createTextNode: x => ({ x }), replaceText: (a, v) => { a.x = v; }, isTextNode: a => "x" in a, setProperty(a, k, v) { (a.props ??= {})[k] = v; }, insertNode: (p, a) => { (p.c ??= []).push(a); a.p = p; }, removeNode: (p, a) => { p.c = (p.c ?? []).filter(y => y !== a); }, getParentNode: a => a.p, getFirstChild: a => a.c?.[0], getNextSibling: () => undefined }; dispose = createRenderer(n).render(view, root); }
      await settle();
      await steps(root);
    } catch (e) { error = e; }
    finally { try { dispose(); } catch (e) { error ??= e; } [console.warn, console.error] = saved; if (root?.remove) root.remove(); }
    return error;
  };
  for (const c of comps) {
    const C = at(c.name); if (typeof C !== "function") continue;
    const probe = probeMod?.probes?.[c.name];
    for (const k of c.controls) {
      const ob = `controls:${k.value}`, p = probe?.controls?.[k.value];
      const decl = `controls(${k.value} by ${k.by}${k.default ? ` default ${k.default}` : ""})`;
      const say = (status, what) => out.push({ line: c.line, ob, status, what: `${c.name}: ${what}` });
      if (!p || typeof p.act !== "function" || typeof p.read !== "function" || !("given" in p) || (k.default && !("other" in p))) {
        say("unverified", `${decl} not run: give the probe's controls.${k.value}: { given, other, act(root), read(root) } — what the prop may hold, what a user does that changes it, and what the component shows`);
        continue;
      }
      if (k.default && same(p.given, p.other)) {
        say("unverified", `${decl} not run: the probe's controls.${k.value}.given and .other are the same value (${JSON.stringify(p.given)}): a change of ${k.default} could not be seen`);
        continue;
      }
      const base = probe?.props?.() ?? {};
      const props = (extra) => { const o = { ...base }; delete o[k.value]; delete o[k.by]; if (k.default) delete o[k.default]; return Object.defineProperties(o, Object.getOwnPropertyDescriptors(extra)); };
      let problem = null, unseen = null;
      // 1. given, nothing written back: the change goes to `by`, what it shows stays
      let calls = [];
      let err = await run(C, props({ [k.value]: p.given, [k.by]: (...a) => { calls.push(a[0]); } }), async root => {
        if (!same(p.read(root), p.given)) { problem = `given ${k.value}, it does not show it (shows ${JSON.stringify(p.read(root))})`; return; }
        await p.act(root); await settle();
        if (!calls.length) { unseen = `the probe's act did not make it call ${k.by}`; return; }
        // a call that asks for the value it was given asks for no change: that it still shows it proves nothing
        if (same(calls[0], p.given)) { unseen = `the probe's act made it call ${k.by} with the value it was given (${JSON.stringify(p.given)}): it asked for no change`; return; }
        if (!same(p.read(root), p.given)) problem = `given ${k.value} and a ${k.by} that writes nothing back, it changed it itself (shows ${JSON.stringify(p.read(root))}): it is not controlled by ${k.value}`;
      });
      if (err) { say("fail", `${decl} probe failed: ${String(err.message ?? err).slice(0, 80)}`); continue; }
      // 2. given, written back: it shows what `by` was called with
      if (!problem && !unseen) {
        const [v, setV] = s.createSignal(p.given); calls = [];
        err = await run(C, props({ get [k.value]() { return v(); }, [k.by]: x => { calls.push(x); setV(() => x); } }), async root => {
          await p.act(root); await settle();
          if (!calls.length) { unseen = `the probe's act did not make it call ${k.by} the second time`; return; }
          // written back, it must show the value asked for — one other than the one it was given
          if (same(calls[calls.length - 1], p.given)) { unseen = `the probe's act made it call ${k.by} with the value it was given (${JSON.stringify(p.given)}) the second time: it asked for no change`; return; }
          if (!same(p.read(root), calls[calls.length - 1])) problem = `given ${k.value} and a ${k.by} that writes it back, it does not show what ${k.by} was given (${JSON.stringify(calls[calls.length - 1])}; shows ${JSON.stringify(p.read(root))})`;
        });
        if (err) { say("fail", `${decl} probe failed: ${String(err.message ?? err).slice(0, 80)}`); continue; }
      }
      // 3. only the default: it starts from it, changes it itself, and reads it once
      if (!problem && !unseen && k.default) {
        const [d, setD] = s.createSignal(p.given);
        err = await run(C, props({ get [k.default]() { return d(); } }), async root => {
          if (!same(p.read(root), p.given)) { problem = `given only ${k.default}, it does not start from it (shows ${JSON.stringify(p.read(root))})`; return; }
          setD(() => p.other); await settle();
          if (!same(p.read(root), p.given)) { problem = `${k.default} changed after it mounted, and it followed (shows ${JSON.stringify(p.read(root))}): it reads ${k.default} more than once, so it is not a default`; return; }
          await p.act(root); await settle();
          if (same(p.read(root), p.given)) problem = `given only ${k.default}, the act left it as it was: it does not change ${k.value} itself`;
        });
        if (err) { say("fail", `${decl} probe failed: ${String(err.message ?? err).slice(0, 80)}`); continue; }
      }
      if (problem) say("fail", `declared ${decl}, but ${problem}`);
      else if (unseen) say("unverified", `${decl} not shown: ${unseen}; give an act that changes it as a user would`);
      else say("ok", `${decl} holds: given, it leaves the change to ${k.by} and shows what it is given${k.default ? `; given only ${k.default}, it changes it itself and reads ${k.default} once` : ""}`);
    }
  }
  return out;
}
/** `instantiates` (09 MO-10a), by running the call. An instantiation is called once in the caller's region, never
 *  re-evaluated, and its owner is that region, so its cleanups run with it. A `pure` fn declared so is called twice under
 *  a Solid owner, with what it is given (a probe's `args`, else no arguments): the calls must add nothing to the global
 *  object, and every timer, interval, animation frame and event listener they start must be released once their owner
 *  is disposed (a one-shot timer that has fired holds nothing). This covers the call, on the arguments it was given:
 *  what its answer's methods do later is not run. Two calls may share what they answer (a loop counted by reference). */
/** Whether running the call is all an `instantiates` row claims: an answer that holds a cleanup function or a promise
 *  makes claims about later calls too (the audit's "callback or cleanup lifetime", "async completion"), which running the
 *  call does not show, and a renderer, a provider or a `ref` parameter is checked otherwise. */
const instantiationOnly = x => x.kind === "fn" && x.pure && x.inst && !x.uses && !x.cbs?.length &&
  /\binstantiates\b/.test(x.text ?? "") && !/\brenders\b|\bnests\(|\bprovides\(/.test(x.text ?? "") && !/\bVoidFunction\b|\(\s*\)\s*=>\s*void|\bPromise(?:Like)?\s*</.test(x.ret ?? "") &&
  !x.params?.some(q => /^ref\s|^signal\s/.test(q)) && !/\bComponent\b/.test(x.ret ?? "");
/** The browser's globals that this process lacks: every `declare var`/`declare function` of TypeScript's DOM library
 *  that is not on Node's global object. */
let domGlobals;
function browserOnly() {
  if (!domGlobals) {
    const text = require("fs").readFileSync(require("node:path").resolve(require("./native.js").backend().binary, "..", "lib.dom.d.ts"), "utf8");
    domGlobals = [...new Set([...text.matchAll(/^declare (?:var|function) ([A-Za-z_$][\w$]*)/gm)].map(m => m[1]))];
  }
  return domGlobals.filter(name => !(name in globalThis));
}
/** Where a lookup came from: the innermost stack frame in a file, unless that is Solid's or this tool's own code (or
 *  Node's, which has no file). */
const toolDirs = ["src", "bin"].map(d => require("path").join(__dirname, "..", d) + require("path").sep);
function lookupSite(solidDirs) {
  const frames = (new Error().stack ?? "").split("\n").slice(1).map(f => /(?:\(|\bat )((?:file:\/\/)?\/[^():]+):\d+:\d+\)?\s*$/.exec(f)?.[1]).filter(Boolean)
    .map(f => f.startsWith("file://") ? require("url").fileURLToPath(f) : f);
  const site = frames.find(f => f !== __filename);
  return site && ![...solidDirs, ...toolDirs].some(d => site.startsWith(d)) ? site : undefined;
}
/** Records, until `stop()`, each lookup of a browser feature this process lacks: a DOM global that Node does not have,
 *  or a member Node's `navigator` lacks. Node is not a browser: a host that looks for one and finds nothing takes its
 *  server or unsupported path, so running it there shows nothing about what its browser path registers and releases
 *  (2026-12-13). Lookups made by Solid (`resolve`: its URL of solid-js) or by this tool are not the host's. */
function recordBrowserLookups(resolve) {
  const g = globalThis, fs = require("fs"), path = require("path"), url = require("url");
  const packageOf = file => { let d = path.dirname(fs.realpathSync(file)); while (d !== path.dirname(d) && !fs.existsSync(path.join(d, "package.json"))) d = path.dirname(d); return d; };
  const solidFile = url.fileURLToPath(resolve), solidRoot = packageOf(solidFile);
  const solidDirs = [solidRoot, ...["@solidjs/web", "@solidjs/signals"].flatMap(name => {
    try { return [packageOf(require.resolve(name, { paths: [solidRoot, path.dirname(solidFile)] }))]; } catch { return []; }
  })].map(d => d + path.sep);
  const looked = new Set(), absent = [];
  for (const name of browserOnly()) {
    Object.defineProperty(g, name, { configurable: true, enumerable: false, get() { if (lookupSite(solidDirs)) looked.add(name); return undefined; } });
    absent.push(name);
  }
  const navigatorWas = Object.getOwnPropertyDescriptor(g, "navigator");
  if (navigatorWas && g.navigator) {
    const real = g.navigator;
    const missing = key => typeof key === "string" && !(key in real) && lookupSite(solidDirs);
    const proxy = new Proxy(real, {
      get(t, key) { if (missing(key)) looked.add("navigator." + key); const v = Reflect.get(t, key, t); return typeof v === "function" ? v.bind(t) : v; },
      has(t, key) { if (missing(key)) looked.add("navigator." + key); return Reflect.has(t, key); },
    });
    Object.defineProperty(g, "navigator", { configurable: true, enumerable: navigatorWas.enumerable, get: () => proxy });
  }
  return {
    looked,
    stop() {
      for (const name of absent) delete g[name];
      if (navigatorWas) Object.defineProperty(g, "navigator", navigatorWas);
    },
  };
}
/** `loaded`: what the module looked for as it was imported (`recordBrowserLookups` around the import), when known. */
async function verifyInstantiates({ x, fn, args, resolve, loaded }) {
  const { createRoot } = await import(resolve);
  const g = globalThis, live = new Map(), listeners = new Set();
  const recording = recordBrowserLookups(resolve), looked = recording.looked;
  for (const name of loaded ?? []) looked.add(name + " (as the module loaded)");
  const saved = {}, wrap = (name, make, clear) => {
    if (typeof g[make] !== "function") return;
    saved[make] = g[make]; saved[clear] = g[clear];
    // a one-shot timer or frame that has fired holds nothing any more
    const once = make !== "setInterval";
    g[make] = function (cb, ...rest) {
      let id;
      const run = once && typeof cb === "function" ? function (...a) { live.delete(id); return cb.apply(this, a); } : cb;
      id = saved[make].call(this, run, ...rest); live.set(id, make); return id;
    };
    if (typeof saved[clear] === "function") g[clear] = function (id) { live.delete(id); return saved[clear].call(this, id); };
  };
  wrap("timeout", "setTimeout", "clearTimeout"); wrap("interval", "setInterval", "clearInterval"); wrap("frame", "requestAnimationFrame", "cancelAnimationFrame");
  const ET = g.EventTarget?.prototype, add = ET?.addEventListener, remove = ET?.removeEventListener;
  const keyOf = (t, type, l, o) => { const capture = typeof o === "boolean" ? o : !!o?.capture; return [t, type, l, capture]; };
  const find = (k) => [...listeners].find(e => e[0] === k[0] && e[1] === k[1] && e[2] === k[2] && e[3] === k[3]);
  if (ET) {
    ET.addEventListener = function (type, l, o) { if (l && !find(keyOf(this, type, l, o))) listeners.add(keyOf(this, type, l, o)); return add.call(this, type, l, o); };
    ET.removeEventListener = function (type, l, o) { const e = find(keyOf(this, type, l, o)); if (e) listeners.delete(e); return remove.call(this, type, l, o); };
  }
  const globalsBefore = new Set(Reflect.ownKeys(g));
  let a, b, threw = null, dispose;
  try {
    createRoot(d => { dispose = d; try { a = fn(...args()); b = fn(...args()); } catch (e) { threw = e; } });
    const added = Reflect.ownKeys(g).filter(k => !globalsBefore.has(k));
    dispose?.();
    await new Promise(r => (saved.setTimeout ?? setTimeout)(r, 30));   // the probe's own wait, not counted
    const left = { timers: [...live.values()], listeners: [...listeners].map(e => e[1]) };
    a = b = undefined;
    if (threw) return { line: x.line, ob: "instantiates", status: "unverified", what: `${x.name}: instantiates not run: it threw (${String(threw.message ?? threw).slice(0, 60)}); give what it needs as a probe's \`args\`` };
    if (added.length) return { line: x.line, ob: "instantiates", status: "fail", what: `${x.name}: declared pure, but the call adds ${added.map(String).slice(0, 3).join(", ")} to the global object` };
    if (left.timers.length || left.listeners.length) return { line: x.line, ob: "instantiates", status: "fail", what: `${x.name}: declared \`instantiates\`, but once its owner is disposed the call still holds ${[...left.timers.map(t => `a ${t}`), ...left.listeners.map(t => `a "${t}" listener`)].slice(0, 4).join(", ")}: an instantiation's cleanups run with its region` };
    if (looked.size) return { line: x.line, ob: "instantiates", status: "unverified", what: `${x.name}: instantiates not shown: the call looked for ${[...looked].slice(0, 3).join(", ")}, which Node does not have, so its browser path did not run; a browser probe (rx-verify-browser) can run it` };
    return { line: x.line, ob: "instantiates", status: "ok", what: `${x.name}: instantiates holds for the call: two calls under an owner add nothing to the global object and start no timer or listener that outlives the owner (its answer's methods are not run)` };
  } finally {
    for (const [k, f] of Object.entries(saved)) if (f) g[k] = f;
    if (ET) { ET.addEventListener = add; ET.removeEventListener = remove; }
    recording.stop();
  }
}

module.exports = { verifyControls, verifyPlacement, verifyComponentUses, verifyCallbacks, rowsOf, partUnder, verifyComponentCallbacks, verifyInstantiates, instantiationOnly, recordBrowserLookups };
