#!/usr/bin/env node
// `rx-verify [--dom] [--record] <file.d.rx>...`: run a declaration's JS module and check the rows that running can check (09 MO-8f's sibling:
// TY-6 checks what types can, this checks what running can). For each declared export: it exists, and a fn is a function.
// For each hook declared `uses(…)` that needs no arguments: called with nothing providing its context, it must throw
// (Solid's `useContext` finds nothing, and the library refuses), or the row claims a need the hook does not have. The
// rest is listed as not verified, with why. A failure that only says there is no browser (no `window`) is not
// verified either; `--dom` runs with happy-dom's browser globals (@happy-dom/global-registrator, from the project).
//
// Probes: `lib.probe.mjs` (or .js) beside `lib.d.rx` may give what only the app has. It exports `probes`, by hook name,
// `{ args: () => [...], fail?: () => [...], run?: result => … }` (the arguments as JS passes them: a `ref` parameter is
// an accessor; `run` uses the result, for a hook that reads its context only then, as a mutation's `mutateAsync`), and
// `provide(children)`, the providers a `uses(…)` hook needs, as a tree (`createComponent(Ctx, { value, get children() {
// return children() } })`). With them: a `uses(…)` hook that needs arguments is run with no provider (it, or `run`, must throw);
// and the hook is mounted (@solidjs/universal) under `provide`, beneath an errored boundary, and every field of its
// declared result (a record's fields, a tuple's parts, a `ref` result) is read in a render effect: a part that holds
// (Solid's NotReadyError) or fails without `pending` or `fails(…)` on it is a mismatch, as is a `ref` part that is not an
// accessor; under `fail`'s arguments a `fails(C)` field must fail with a C. A `pure` fn (one that makes nothing) is
// called twice with the same arguments and must answer alike. For each `c` a component `provides(c)`, it is mounted
// (with the probe's `props`) around a hook or a part of the same file that uses `c` alone and fails without it, which
// must then run cleanly. A component's function-typed props are run with the probe's props, each wrapped in a spy.
// Placement rows (`renders…`, `nests(…)`, `outlet`, a prop's `renders T`) are checked against a scene the probe gives
// (`scene(lib, h)`), `draft` rows by calling the setter, and a component's `uses(…)` (a kit's compound part) by rendering
// it alone, where it must fail or warn, and inside a component of the file that provides it (`probes[P].around` when the
// provider renders something else than its children), where it must not: src/verify-place.js. RXV_DEBUG=1 names each
// export on stderr as it is checked.
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");


/** The declaration's exports, as far as the runner needs them. */
function exportsOf(text) {
  const out = [];
  text.split("\n").forEach((l0, i) => {
    const l = l0; // rowText already removed comments outside string literals.
    let m;
    if ((m = /^\s*export\s+(?:server\s+|client\s+)?(pure\s+)?fn\s+([A-Za-z_$][\w$]*)\s*/.exec(l))) {
      let open = m[0].length;
      if (l[open] === "<") open = matching(l, open) + 1;
      while (/\s/.test(l[open] ?? "")) open++;
      if (l[open] !== "(") return;
      const close = matching(l, open);
      const params = splitTop(l.slice(open + 1, close)).map(p => p.trim()).filter(Boolean);
      const after = l.slice(close + 1).replace(/^\s*:\s*/, "");
      const ret = after.split(/\s(?=uses\(|provides\(|nests\(|renders\b|instantiates\b|rejects\(|trusted\b)/)[0].trim();
      // MO-10g: its callbacks, a parameter typed as a function or a function-typed field of a record parameter (`ref` too)
      const cbs = [];
      params.forEach((p0, index) => {
        const c = p0.indexOf(":"); if (c < 0) return; const ty = p0.slice(c + 1).trim().replace(/^ref\s+/, "");
        const name = p0.slice(0, c).replace(/^(ref|signal|draft)\s+|\?$/g, "").replace(/^\.\.\./, "").trim();
        // MO-10j: `tracked` before the function type — the library is expected to call it inside a computation
        // MO-10g: `handler` before it — the library is expected to call it later, outside any computation
        const fnType = t => /^(?:(?:tracked|handler)\s+)?\(.*\)\s*=>/.test(t), trackedOf = t => /^tracked\s/.test(t), handlerOf = t => /^handler\s/.test(t);
        if (fnType(ty)) cbs.push({ index, name, ref: /^ref\s/.test(p0), tracked: trackedOf(ty), handler: handlerOf(ty) });
        else if (ty.startsWith("{")) for (const f of splitTop(ty.slice(1, matching(ty, 0)))) { const m2 = /^\s*([A-Za-z_$][\w$]*)\??\s*:\s*([\s\S]*)$/.exec(f); if (m2 && fnType(m2[2].trim())) cbs.push({ index, field: m2[1], name: `${name}.${m2[1]}`, ref: /^ref\s/.test(p0), tracked: trackedOf(m2[2].trim()), handler: handlerOf(m2[2].trim()) }); }
      });
      const fields = ret.startsWith("{") ? fieldsOf(ret) : ret.startsWith("[") ? partsOf(ret) : /^ref\s/.test(ret) ? [{ path: [], holds: false, fails: [], ref: true }] : null;
      const inst = /\binstantiates\b|\brenders\b|\bnests\(|\bprovides\(/.test(l) || /\bComponent\b/.test(ret) || params.some(q => /^ref\s/.test(q));
      // MO-10i (2026-11-22): `draft list: T[]` — a parameter the fn changes in place, during the call
      const drafts = params.flatMap((p, index) => /^draft\s+[A-Za-z_$]/.test(p) ? [index] : []);
      out.push({ kind: "fn", params, ret, name: m[2], line: i + 1, text: l, pure: !!m[1], inst, drafts, required: params.filter(p => !/^((ref|draft)\s+)?[\w$]+\?/.test(p)).length, uses: /\buses\(/.test(l), usesNames: names(l, "uses"), keeps: names(l, "keeps"), holds: /\bpending\b|\bfails\(/.test(l), fields, cbs });
    } else if ((m = /^\s*export\s+component\s+([A-Za-z_$][\w$.]*)/.exec(l))) out.push({ kind: "component", name: m[1], line: i + 1, provides: /\bprovides\(/.test(l), providesNames: names(l, "provides"), usesNames: names(l, "uses") });   // MO-11q: a member, `Dialog.Trigger`
    else if ((m = /^\s*export\s+error\s+([A-Za-z_$][\w$]*)/.exec(l))) out.push({ kind: "error", name: m[1], line: i + 1 });
    else if ((m = /^\s*export\s+const\s+([A-Za-z_$][\w$]*)/.exec(l))) out.push({ kind: "value", name: m[1], line: i + 1 });   // MO-8g
  });
  return out;
}

/** The contexts a row names: `uses(a, b)` gives [a, b]. */
function names(l, word) { const m = new RegExp(`\\b${word}\\(([^)]*)\\)`).exec(l); return m ? m[1].split(",").map(x => x.trim()).filter(Boolean) : []; }
/** A field's or a part's rows, then its type: `ref pending fails(E) T`. */
function rowsOf(ty) {
  let holds = false, fails = [], ref = false;
  for (;;) { let k; if ((k = /^ref\s+/.exec(ty))) { ref = true; ty = ty.slice(k[0].length); } else if ((k = /^pending\b\s*/.exec(ty))) { holds = true; ty = ty.slice(k[0].length); } else if ((k = /^fails\(([^)]*)\)\s*/.exec(ty))) { fails = k[1].split(",").map(x => x.trim()).filter(Boolean); ty = ty.slice(k[0].length); } else break; }
  return { holds, fails, ref, ty };
}
/** A declared tuple result's parts (MO-10b): `[ref any, (v: any) => void]`, by index. */
function partsOf(t) {
  const body = t.trim().slice(1, matching(t.trim(), 0));
  return splitTop(body).map((x, i) => { const r = rowsOf(x.trim()); return { path: [String(i)], holds: r.holds, fails: r.fails, ref: r.ref }; });
}
// Skip delimiters in literal types and the closing angle of an arrow.
function* delimiters(s, from) {
  for (let i = from; i < s.length; i++) {
    const c = s[i];
    if (c === '"' || c === "'" || c === "`") {
      while (++i < s.length && s[i] !== c) if (s[i] === "\\") i++;
    } else if (c !== ">" || s[i - 1] !== "=") yield i;
  }
}
function matching(s, i) {
  let d = 0;
  for (const j of delimiters(s, i)) {
    if ("({[<".includes(s[j])) d++;
    else if (")}]>".includes(s[j]) && --d === 0) return j;
  }
  return s.length;
}
function splitTop(s) {
  const out = []; let d = 0, from = 0;
  for (const j of delimiters(s, 0)) {
    const c = s[j];
    if ("({[<".includes(c)) d++;
    else if (")}]>".includes(c)) d--;
    else if ((c === "," || c === ";") && d === 0) { out.push(s.slice(from, j)); from = j + 1; }
  }
  out.push(s.slice(from)); return out.filter(x => x.trim());
}
/** A declared record result's fields, as paths: `{ data: pending fails(Error) any; at: { x: number } }` gives
 *  [{ path: ["data"], holds: true, fails: ["Error"] }, { path: ["at", "x"], … }]: what each read may do (MO-10f). */
function fieldsOf(t, pre = []) {
  const body = t.trim().slice(1, matching(t.trim(), 0));
  const out = [];
  for (const f of splitTop(body)) {
    const m = /^\s*([A-Za-z_$][\w$]*)\??\s*:\s*([\s\S]*)$/.exec(f); if (!m) continue;
    const { holds, fails, ref, ty } = rowsOf(m[2].trim());
    const path = [...pre, m[1]];
    if (ty.startsWith("{") && !holds && !fails.length && !ref) out.push(...fieldsOf(ty, path)); else out.push({ path, holds, fails, ref });
  }
  return out;
}

/** Mount `hook(...args)` under the probe's providers and an errored boundary; read each field in a render effect. */
async function mount(dir, mod, probeMod, hook, args, fields, run, provide = probeMod?.provide) {
  const from = p => pathToFileURL(require.resolve(p, { paths: [dir, __dirname] })).href;
  const s = await import(from("solid-js"));
  const { createRenderer } = await import(from("@solidjs/universal"));
  const n = { createElement: t => ({ t, c: [] }), createTextNode: x => ({ x }), replaceText: (a, v) => { a.x = v; }, isTextNode: a => "x" in a, setProperty() {}, insertNode: (p, a) => { (p.c ??= []).push(a); a.p = p; }, removeNode: (p, a) => { p.c = (p.c ?? []).filter(y => y !== a); }, getParentNode: a => a.p, getFirstChild: a => a.c?.[0], getNextSibling: () => undefined };
  const R = createRenderer(n);
  const seen = new Map(fields.map(f => [f.path.join("."), { pending: false, value: false, failed: null, notAccessor: false }]));
  let boundary = null, result, runError = null;
  const Probe = () => {
    const r = (result = hook(...args));
    for (const f of fields) {
      const k = f.path.join("."), st = seen.get(k);
      s.createRenderEffect(() => { try { let v = r; for (const p of f.path) v = v?.[p]; if (f.ref) { if (typeof v !== "function") { st.notAccessor = true; return { v }; } v = v(); } return { v }; } catch (e) { if (e?.name === "NotReadyError" || e?.constructor?.name === "NotReadyError") { st.pending = true; throw e; } return { e }; } },
        x => { if ("e" in x) st.failed = x.e; else st.value = true; });
    }
    return null;
  };
  const errored = () => s.createComponent(s.Errored, { fallback: e0 => { boundary = typeof e0 === "function" ? e0() : e0; return null; }, get children() { return s.createComponent(Probe, {}); } });
  let dispose = () => {}, renderError = null;   // a provider that throws as it mounts (props the probe did not give)
  // with a document (--dom) the browser build renders, as for a library whose components are DOM (TanStack Router's)
  const view = () => provide ? provide(errored, s) : errored();
  try {
    if (typeof document !== "undefined" && document.body) { const web = await import(from("@solidjs/web")); const el = document.createElement("div"); document.body.appendChild(el); dispose = web.render(view, el); }
    else dispose = R.render(view, { t: "root", c: [] });
  } catch (e) { renderError = e; return { seen, boundary, runError, renderError }; }
  for (let i = 0; i < 20; i++) { s.flush(); await new Promise(r => setTimeout(r, 10)); if ([...seen.values()].every(x => x.value || x.failed) || boundary) break; }
  if (run) { try { await run(result); } catch (e) { runError = e; } }
  dispose();
  return { seen, boundary, runError, renderError };
}

async function verify(file) {
  const base = file.slice(0, -".d.rx".length);
  const spec = require("../src/boundary.js").moduleOf(file);
  const js = spec && !spec.startsWith(".")
    ? require("../src/declare-run.js").resolveModule(spec, path.dirname(path.resolve(file)))
    : require("../src/beside.js").jsOf(file);
  if (!js) return [{ line: 1, status: "fail", what: `no JS module beside ${path.basename(file)}` }];
  require("../src/declare-run.js").compileJsx(path.dirname(path.resolve(js)));   // a package that ships .jsx runs compiled (its solid build)
  // what the module looks for while it loads: a browser feature Node lacks means its instantiations may take their
  // no-browser path (verify-place.js `recordBrowserLookups`)
  const loading = require("../src/verify-place.js").recordBrowserLookups(pathToFileURL(require.resolve("solid-js", { paths: [path.dirname(path.resolve(js)), __dirname] })).href);
  let mod;
  try { mod = await import(pathToFileURL(path.resolve(js)).href); } finally { loading.stop(); }
  const probeFile = [".probe.mjs", ".probe.js"].map(x => base + x).find(f => fs.existsSync(f));
  const probeMod = probeFile ? await import(pathToFileURL(path.resolve(probeFile)).href) : null;
  const dir = path.dirname(path.resolve(js));
  const solid = await import(pathToFileURL(require.resolve("solid-js", { paths: [dir] })).href);
  const { createRoot } = solid;
  const out = [];
  const at = n => n.split(".").reduce((o, k) => o?.[k], mod);   // MO-11q: `Dialog.Trigger` is a member of `Dialog`
  // each row as one line, at the line it starts on, as the crate's parser spans it: a claim on a row's later line (a props
  // record broken over lines, then `provides(theme)`) is read as the row's
  const text = require("../src/strict.js").rowText(file);
  const usesHeld = new Set();   // hooks whose uses(…) row held: with no provider they throw or warn (provides(c) needs one)
  // a provider last, so every hook's uses(…) is known when its provides(c) is checked; the results stay in line order
  const rows = exportsOf(text), isProv = x => x.kind === "component" && x.providesNames.length;
  const exercises = new Set();
  const declared = require("../src/strict.js").rowsOf(file);
  for (const fn of rows) {
    if (fn.kind !== "fn") continue;
    const row = declared.find(r => r.line === fn.line && r.name === fn.name);
    for (const c of row?.inferredCallbacks ?? []) {
      if (fn.cbs.some(cb => cb.name === c.name)) continue;
      fn.cbs.push({ ...c, field: c.path.join(".") || undefined });
    }
  }
  const first = out.length;
  for (const x of [...rows.filter(x => !isProv(x)), ...rows.filter(isProv)]) { if (process.env.RXV_DEBUG) fs.writeSync(2, `[rx-verify] ${x.name}\n`);
    const v = at(x.name);
    if (v === undefined) { out.push({ line: x.line, ob: "exists", status: "fail", what: `${x.name}: ${path.basename(js)} exports nothing by that name` }); continue; }
    if (x.kind === "value") { out.push({ line: x.line, ob: "exists", status: "ok", what: `${x.name}: a value, exported` }); continue; }
    if (x.kind === "error") { const ok = typeof v === "function" && v.prototype instanceof Error; out.push({ line: x.line, ob: "exists", status: ok ? "ok" : "fail", what: `${x.name}: ${ok ? "an Error subclass" : "declared an error, but is not an Error subclass"}` }); continue; }
    if (typeof v !== "function") { out.push({ line: x.line, ob: "exists", status: "fail", what: `${x.name}: declared a ${x.kind}, but is a ${typeof v}` }); continue; }
    out.push({ line: x.line, ob: "exists", status: "ok", what: `${x.name}: exported, a function`, quiet: true });   // what the record needs; the line printed is the check below
    const probe = probeMod?.probes?.[x.name];
    // MO-10a: a pure fn declared `instantiates` is run for that (verify-place.js `verifyInstantiates`), with the
    // probe's arguments or none, before the checks of its answer; one that needs arguments no probe gives is not run
    const instantiation = require("../src/verify-place.js").instantiationOnly(x) && !probe?.exercise && (probe?.args || !x.required);
    if (instantiation)
      out.push(await require("../src/verify-place.js").verifyInstantiates({ x, fn: v, args: () => probe?.args?.() ?? [], resolve: pathToFileURL(require.resolve("solid-js", { paths: [dir, __dirname] })).href, loaded: loading.looked }));
    if (x.kind === "fn" && probe?.exercise) {
      exercises.add(x.line);
      const row = declared.find(r => r.line === x.line && r.name === x.name);
      out.push(await require("../src/verify-exercise.js").verifyExercise(solid, row, x, v, probe));
      continue;
    }
    if (x.kind === "fn" && x.uses) {
      if (x.required && !probe?.args) out.push({ line: x.line, ob: "uses", status: "unverified", what: `${x.name}: uses(…) not run, it needs ${x.required} argument${x.required > 1 ? "s" : ""} (give them in a probe)` });
      else {
        let threw = null, dispose = () => {}, result;
        const warned = [];   // a hook that warns, not throws, with no provider (TanStack Router's `useRouter must be used inside a <RouterProvider>`)
        const saved = [console.warn, console.error]; console.warn = console.error = (...a) => { warned.push(a.map(String).join(" ")); };
        try {
          createRoot(d => { dispose = d; try { result = v(...(probe?.args?.() ?? [])); } catch (e) { threw = e; } });
          if (!threw && probe?.run) { try { await probe.run(result); } catch (e) { threw = e; } }   // a hook that reads its context lazily: the probe uses what it gave
          dispose();
        } finally { [console.warn, console.error] = saved; }
        if (!threw && warned.length) { out.push({ line: x.line, ob: "uses", status: "ok", what: `${x.name}: uses(…) holds: with no provider it warns (${warned[0].slice(0, 60)})` }); if (!x.fields) continue; }
        else {
        // the control: under its providers, the same `run` must not throw, or the probe (not the row) is what failed
        const control = threw && probe?.run && probeMod?.provide ? (await mount(dir, mod, probeMod, v, probe.args?.() ?? [], [], probe.run)).runError : null;
        if (control) out.push({ line: x.line, ob: "uses", status: "unverified", what: `${x.name}: the probe's run throws under its providers too (${String(control.message || control).slice(0, 60)}): fix the probe` });
        else out.push(threw ? { line: x.line, ob: "uses", status: "ok", what: `${x.name}: uses(…) holds: with no provider it throws (${String(threw.message || threw.name || threw).slice(0, 60)})` }
          : { line: x.line, status: "fail", what: `${x.name}: declared uses(…), but called with no provider it neither throws nor warns: does it read a context?` });
        }
      }
      if (out.some(r => r.line === x.line && r.ob === "uses" && r.status === "ok")) usesHeld.add(x.name);
      if (!x.fields) continue;
    }
    if (x.kind === "fn" && x.fields && (probe?.args || !x.required)) {
      const fails = x.fields.filter(f => f.fails.length);
      const ran = await mount(dir, mod, probeMod, v, probe?.args?.() ?? [], x.fields);
      // what failed only for want of a browser (no `window` here) is no evidence either way: run with --dom
      const envErr = [ran.boundary, ...x.fields.map(f => ran.seen.get(f.path.join(".")).failed)].find(environmental);
      if (envErr) { out.push({ line: x.line, ob: "fields", status: "unverified", what: `${x.name}: not run: it needs a browser (${String(envErr.message ?? envErr).slice(0, 40)}); run rx-verify with --dom` }); continue; }
      const bad = [];
      for (const f of x.fields) {
        const st = ran.seen.get(f.path.join("."));
        if (st.pending && !f.holds) bad.push(`${f.path.join(".")} holds (its first read is not ready), and is not declared pending`);
        if (st.notAccessor) bad.push(`${f.path.join(".") || "the result"} is declared ref, but is not an accessor (a function)`);
        if (st.failed && !f.fails.length) bad.push(`${f.path.join(".")} fails (${String(st.failed?.message ?? st.failed).slice(0, 40)}), and is not declared fails(…)`);
      }
      if (ran.boundary && !fails.length && !(ran.boundary?.name === "NotReadyError")) bad.push(`it fails into the errored boundary (${String(ran.boundary?.message ?? ran.boundary).slice(0, 40)}), and no field is declared fails(…)`);
      const held = x.fields.filter(f => f.holds).map(f => f.path.join("."));
      const heldSeen = held.filter(k => ran.seen.get(k).pending);
      out.push(bad.length ? { line: x.line, ob: "fields", status: "fail", what: `${x.name}: ${bad.join("; ")}` }
        : { line: x.line, status: "ok", what: `${x.name}: its fields read as declared${heldSeen.length ? ` (${heldSeen.join(", ")} held, then answered)` : ""}` });
      if (fails.length) {
        if (!probe?.fail) out.push({ line: x.line, ob: "fails", status: "unverified", what: `${x.name}: fails(…) not run (give failing arguments as the probe's fail)` });
        else {
          const r2 = await mount(dir, mod, probeMod, v, probe.fail(), x.fields);
          const got = r2.boundary ?? fails.map(f => r2.seen.get(f.path.join(".")).failed).find(Boolean);
          const classes = [...new Set(fails.flatMap(f => f.fails))];
          const ok = got && classes.some(c => c === "Error" ? got instanceof Error : typeof mod[c] === "function" && got instanceof mod[c]);
          out.push(ok ? { line: x.line, ob: "fails", status: "ok", what: `${x.name}: under the failing arguments it fails with ${got.constructor?.name ?? "an error"}, as declared` }
            : { line: x.line, status: "fail", what: `${x.name}: under the failing arguments ${got ? `it fails with ${got.constructor?.name}, not ${classes.join(" or ")}` : "nothing fails"}` });
        }
      }
      continue;
    }
    // MO-10i (2026-11-22): a `draft` parameter. The fn is run with the probe's arguments, what it is given at that
    // position watched: it must change it during the call (else the word claims a change the fn does not make), and
    // must not change it after it returned (else it kept the draft, which the word says it does not)
    if (x.kind === "fn" && x.drafts?.length) {
      if (!probe?.args) { out.push({ line: x.line, ob: "draft", status: "unverified", what: `${x.name}: its \`draft\` parameter is not run: with the arguments it is called with (a probe's \`args\`) it is checked to change what it is given during the call, and not after` }); continue; }
      const args = probe.args(); let during = 0, after = 0, returned = false, threw = null;
      const watch = o => o === null || typeof o !== "object" ? o : new Proxy(o, {
        get: (t, k, r) => watch(Reflect.get(t, k, r)),
        set: (t, k, val) => { returned ? after++ : during++; return Reflect.set(t, k, val); },
        deleteProperty: (t, k) => { returned ? after++ : during++; return Reflect.deleteProperty(t, k); },
      });
      const others = watchArgs(args, x.drafts);   // MO-10i (2026-12-13): the parameters not declared `draft` are not written
      try { await v(...others.args.map((a, i) => x.drafts.includes(i) ? watch(a) : a)); } catch (e) { threw = e; }
      returned = true;
      await new Promise(r => setTimeout(r, 20));
      if (!threw && others.writes.length) { out.push({ line: x.line, ob: "draft", status: "fail", what: `${x.name}: it writes into a parameter not declared \`draft\` (${argWrites(x, others.writes)}): a source's value given there is read-only, so the write is refused in development and lost in production — declare that parameter \`draft\` too, or copy before changing it` }); continue; }
      out.push(threw ? { line: x.line, ob: "draft", status: "unverified", what: `${x.name}: its \`draft\` parameter is not run: it threw (${String(threw.message ?? threw).slice(0, 50)})` }
        : after ? { line: x.line, ob: "draft", status: "fail", what: `${x.name}: declared to change its \`draft\` parameter during the call, but it changed it after it returned: it kept what it was given` }
        : !during ? { line: x.line, ob: "draft", status: "fail", what: `${x.name}: its parameter is declared \`draft\`, but with the probe's arguments it changed nothing of what it was given` }
        : { line: x.line, ob: "draft", status: "ok", what: `${x.name}: it changes its \`draft\` parameter in place during the call (${during} write${during === 1 ? "" : "s"}), and not after` });
      continue;
    }
    // pure (MO-8): with the same arguments, two calls answer alike (promises awaited); a fn that makes something is not run.
    // A write into what it is given contradicts it too (MO-10i, 2026-12-13): a pure fn changes nothing.
    if (x.kind === "fn" && x.pure && !x.inst && !x.uses && (probe?.args || !x.required)) {
      let a, b, threw = null;
      const wa = watchArgs(probe?.args?.() ?? []), wb = watchArgs(probe?.args?.() ?? []);
      createRoot(d => { try { a = v(...wa.args); b = v(...wb.args); } catch (e) { threw = e; } d(); });
      try { [a, b] = await Promise.all([a, b]); } catch (e) { threw ??= e; }
      await new Promise(r => setTimeout(r, 20));
      const wrote = [...wa.writes, ...wb.writes];
      if (!threw && wrote.length) { out.push({ line: x.line, ob: "pure", status: "fail", what: `${x.name}: declared pure, but it writes into what it is given (${argWrites(x, wrote)}): a source's value given there is read-only, so the write is refused in development and lost in production — declare the parameter \`draft\` and drop \`pure\`, or copy before changing it` }); continue; }
      out.push(threw ? { line: x.line, ob: "pure", status: "unverified", what: `${x.name}: pure not run: it threw (${String(threw.message ?? threw).slice(0, 50)})` }
        : same(a, b) ? { line: x.line, ob: "pure", status: "unverified", what: `${x.name}: pure not contradicted: two calls with the same arguments answer alike and write nothing into what they are given, which cannot show a fn is pure` }   // RFC 28: running can refute purity, never establish it
        : { line: x.line, ob: "pure", status: "fail", what: `${x.name}: declared pure, but two calls with the same arguments answer differently (${show(a)} then ${show(b)})` });
      continue;
    }
    // provides(c) (MO-12c, RFC 28): each context is its own claim, answered only by actual provision: a hook or a part of
    // the same file that uses `c` and nothing else, shown to fail (or warn) with no provider, runs cleanly under the
    // component. A hook declared `uses(a, b)` cannot tell which of the two it read, so it answers neither: `b` would be
    // recorded ok through a hook that reads only `a` (revised after review)
    if (x.kind === "component" && x.providesNames.length) {
      const all = exportsOf(text);
      const props = probe?.props?.() ?? {};
      // inside it: as its children, or as the probe says (`around`, for a provider that renders something else, as a router)
      const wrap = probe?.around ? probe.around : (children, sol) => sol.createComponent(v, Object.defineProperty({ ...props }, "children", { get: () => children(), enumerable: true }));
      const runs = new Map();   // a hook mounted once, whatever contexts it answers for
      const only = (u, c) => u?.length === 1 && u[0] === c;
      for (const c of x.providesNames) {
        const ob = `provides:${c}`;
        const hook = all.find(h => h.kind === "fn" && only(h.usesNames, c) && usesHeld.has(h.name) && (probeMod?.probes?.[h.name]?.args || !h.required) && typeof mod[h.name] === "function");
        const part = !hook && all.find(p => p.kind === "component" && p !== x && only(p.usesNames, c) && typeof at(p.name) === "function");
        if (part) {   // MO-11q: a kit's part, rendered alone (it must fail or warn) and inside the component (it must not fail)
          const r = await require("../src/verify-place.js").partUnder({ part: at(part.name), partProps: probeMod?.probes?.[part.name]?.props?.() ?? {}, wrap, resolve: p => pathToFileURL(require.resolve(p, { paths: [dir, __dirname] })).href });
          out.push(!r.alone ? { line: x.line, ob, status: "unverified", what: `${x.name}: provides(${c}) not shown: ${part.name}, which uses it, renders with no provider too` }
            : r.inside ? { line: x.line, ob, status: "fail", what: `${x.name}: declared provides(${c}), but ${part.name}, which uses it, still fails under it (${String(r.inside.message ?? r.inside).slice(0, 60)})` }
            : { line: x.line, ob, status: "ok", what: `${x.name}: provides(${c}) holds: ${part.name}, which uses it alone, fails without it and renders under it` });
          continue;
        }
        if (!hook) { out.push({ line: x.line, ob, status: "unverified", what: `${x.name}: provides(${c}) not run: no hook or component in this file uses ${c} alone and is shown to fail without it (with a probe's arguments if it needs any)` }); continue; }
        if (!runs.has(hook.name)) runs.set(hook.name, await mount(dir, mod, probeMod, mod[hook.name], probeMod?.probes?.[hook.name]?.args?.() ?? [], [], null, wrap));
        const ran = runs.get(hook.name);
        if (ran.renderError) { out.push({ line: x.line, ob, status: "unverified", what: `${x.name}: provides(${c}) not run: it threw as it mounted (${String(ran.renderError.message ?? ran.renderError).slice(0, 50)}); give its props as the probe's props` }); continue; }
        out.push(ran.boundary && ran.boundary?.name !== "NotReadyError" ? { line: x.line, ob, status: "fail", what: `${x.name}: declared provides(${c}), but ${hook.name}, which uses it, still fails under it (${String(ran.boundary.message ?? ran.boundary).slice(0, 60)})` }
          : { line: x.line, ob, status: "ok", what: `${x.name}: provides(${c}) holds: ${hook.name} runs under it` });
      }
      continue;
    }
    const left = [x.pure && !x.inst && "pure", x.holds && "pending/fails", x.provides && "provides"].filter(Boolean);
    // a fn that makes something each call is not pure by two calls answering alike: that claim does not apply (n/a)
    if (!left.length && instantiation) continue;   // run above
    if (!left.length && x.pure && x.inst) { out.push({ line: x.line, ob: "pure", status: "na", what: `${x.name}: a fn that makes something each call: two calls are not alike by design` }); continue; }
    out.push({ line: x.line, ob: "exists", status: "ok", what: `${x.name}: a ${x.kind}` });
    for (const o of left) out.push({ line: x.line, ob: o === "pending/fails" ? "fields" : o, status: "unverified", what: `${x.name}: ${o} not run (it needs what the app passes: give it in a probe)` });
  }
  out.splice(first, out.length - first, ...out.slice(first).map((r, i) => [r, i]).sort((a, b) => a[0].line - b[0].line || a[1] - b[1]).map(([r]) => r));
  // MO-10g: callbacks, by running: a closure at a declared function-typed parameter is checked as a handler
  out.push(...(await require("../src/verify-place.js").verifyCallbacks({ fns: rows.filter(x => x.kind === "fn" && x.cbs?.length && !exercises.has(x.line)), at, probeMod, resolve: pathToFileURL(require.resolve("solid-js", { paths: [dir, __dirname] })).href, mount: (fn, args, run) => mount(dir, mod, probeMod, fn, args, [], run) })));   // each tagged with its position, `callbacks:<name>` (RFC 29)
  // RFC 29: a component's function-typed props, by rendering it (the crate names them: each row's `callbacks:<prop>`)
  const cbComps = require("../src/strict.js").rowsOf(file).filter(r => r.kind === "component").flatMap(r => {
    const cbs = (r.obligations ?? []).filter(o => o.startsWith("callbacks:")).map(o => o.slice("callbacks:".length)).map(name => {
      const m = new RegExp(`(?:^|[{;,\\s])${name.replace(/[$]/g, "\\$")}\\??\\s*:\\s*(handler|tracked)?`).exec(r.text);
      return { name, handler: m?.[1] === "handler", tracked: m?.[1] === "tracked" };
    });
    return cbs.length ? [{ name: r.name, line: r.line, cbs }] : [];
  });
  out.push(...(await require("../src/verify-place.js").verifyComponentCallbacks({ comps: cbComps, at, probeMod, resolve: p => pathToFileURL(require.resolve(p, { paths: [dir, __dirname] })).href })));
  // MO-11r, MO-10i: where it renders what it is given (with the probe's scene), and its drafts
  const from = p => pathToFileURL(require.resolve(p, { paths: [dir, __dirname] })).href;
  out.push(...(await require("../src/verify-place.js").verifyPlacement({ text, mod, probeMod, dir, resolve: from })).map(r => ({ ob: "placement", ...r })));
  // MO-11t: each controlled prop (`controls:<value>`), by rendering it with the probe's values and act
  const ctlComps = require("../src/strict.js").rowsOf(file).filter(r => r.kind === "component" && r.controls?.length).map(r => ({ name: r.name, line: r.line, controls: r.controls }));
  out.push(...(await require("../src/verify-place.js").verifyControls({ comps: ctlComps, at, probeMod, resolve: from })));
  out.push(...(await require("../src/verify-place.js").verifyComponentUses({ comps: exportsOf(text).filter(x => x.kind === "component"), at, probeMod, resolve: from })).map(r => ({ ob: "uses", ...r })));
  // MO-8j: a claim the crate reads in a row that no check above answered is not verified (a layout the checks above
  // misread, or a claim running cannot test): said here, and recorded so
  out.push(...require("../src/strict.js").unanswered(file, out));
  return out;
}

/** Structural equality, for `pure`: functions are alike when both are functions. */
/** MO-10i (2026-12-13): the writes a fn makes into the plain records and arrays it is given, at the positions not in `skip`.
 *  A `.rx` program hands JS its sources' values read-only (a store: Solid refuses the write in development, and production
 *  drops it), so a fn that changes what it is given must say so (`draft`). Only plain records and arrays are watched: an
 *  element, a class instance or a function is the fn's to change. Each argument is watched at any depth, as reached. */
function watchArgs(args, skip = []) {
  const writes = [];
  const plain = o => o !== null && typeof o === "object" && (Array.isArray(o) || Object.getPrototypeOf(o) === Object.prototype || Object.getPrototypeOf(o) === null);
  const proxies = new WeakMap();
  const step = (at, k) => typeof k === "string" && /^\d+$/.test(k) ? `${at}[${k}]` : `${at}.${String(k)}`;
  const wrap = (o, at) => {
    if (!plain(o)) return o;
    if (proxies.has(o)) return proxies.get(o);
    const p = new Proxy(o, {
      get: (t, k, r) => {
        const val = Reflect.get(t, k, r); const d = Reflect.getOwnPropertyDescriptor(t, k);
        return typeof k === "symbol" || (d && !d.configurable && !d.writable) ? val : wrap(val, step(at, k));
      },
      set: (t, k, val) => { writes.push(step(at, k)); return Reflect.set(t, k, val); },   // on the target: no second report from defineProperty
      deleteProperty: (t, k) => { writes.push(step(at, k)); return Reflect.deleteProperty(t, k); },
      defineProperty: (t, k, d) => { writes.push(step(at, k)); return Reflect.defineProperty(t, k, d); },
    });
    proxies.set(o, p);
    return p;
  };
  return { args: args.map((a, i) => skip.includes(i) ? a : wrap(a, `#${i}`)), writes };
}
/** The written places, named by the declaration's parameters: `list[0]`, `opts.x`. */
function argWrites(x, writes) {
  const named = [...new Set(writes)].map(w => w.replace(/^#(\d+)/, (_, i) => (x.params[+i] ?? `#${i}`).split(":")[0].replace(/^(ref|signal|draft)\s+|\?$/g, "").replace(/^\.\.\./, "").trim()));
  return named.slice(0, 3).join(", ") + (named.length > 3 ? `, and ${named.length - 3} more` : "");
}

function same(a, b, seen = new Set()) {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (typeof a === "function") return true;
  if (typeof a !== "object") return false;
  if (seen.has(a)) return true; seen.add(a);
  if (Array.isArray(a) !== Array.isArray(b) || Object.getPrototypeOf(a) !== Object.getPrototypeOf(b)) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every(k => same(a[k], b[k], seen));
}
const show = v => { try { return JSON.stringify(v)?.slice(0, 30) ?? String(v); } catch { return String(v); } };

/** A failure that says only that there is no browser here (a missing `window`, `document`, …). */
function environmental(e) {
  return !!e && (e instanceof ReferenceError || /\bis not defined\b|\b(window|document|navigator|localStorage|matchMedia)\b/.test(String(e.message ?? "")) || environmental(e.cause));
}

(async () => {
  const dom = process.argv.includes("--dom");
  const record = process.argv.includes("--record");   // MO-8j: write what was verified beside each declaration
  const types = process.argv.includes("--types");
  const analyze = process.argv.includes("--static");
  const plan = process.argv.includes("--generate"), generated = process.argv.includes("--generated");
  const files = process.argv.slice(2).filter(a => !["--generate", "--generated", "--dom", "--record", "--types", "--static"].includes(a));
  if ((plan && (files.length !== 1 || generated || record)) || ((plan || generated) && (types || analyze || dom)) || !files.length || files.some(f => f.startsWith("-") || !f.endsWith(".d.rx")) || ((types || analyze) && (dom || record)) || (types && analyze)) {
    console.error("usage: rx-verify [--generate | --static | --types | [--generated | --dom] [--record]] <file.d.rx>...");
    process.exit(2);
  }
  if (dom) {   // a browser's globals, from happy-dom, resolved from the project: its hooks then run as in a page
    let reg;
    try { reg = require(require.resolve("@happy-dom/global-registrator", { paths: [process.cwd(), __dirname] })); }
    catch { process.stderr.write("rx-verify --dom: install @happy-dom/global-registrator in the project\n"); process.exit(2); }
    reg.GlobalRegistrator.register({ url: "http://localhost/" });
  }
  let fails = 0;
  for (const f of files) {
    const file = path.resolve(f);
    const parsed = require("../src/rxc.js").rows(file);
    if (parsed.error) throw new Error(f + ": " + parsed.error);
    const strict = require("../src/strict.js");
    const fixture = file.replace(/\.d\.rx$/, ".probe.json");
    if (plan || generated) {
      const lifecycle = require("../src/lifecycle.js");
      const candidates = lifecycle.candidates(exportsOf(strict.rowText(file)), strict.rowsOf(file));
      if (plan) console.log(JSON.stringify(lifecycle.template(candidates), null, 2));
      else {
        const results = await lifecycle.run(file, fixture, candidates);
        for (const r of results) {
          console.log(f + ":" + r.line, r.status, r.what);
          if (r.status === "fail") fails++;
        }
        if (record) strict.writeRecord(file, results);
      }
      continue;
    }
    if (record && fs.existsSync(fixture)) throw new Error("use --generated --record for " + fixture);
    if (analyze) {
      const rows = require("../src/strict.js").rowsOf(file);
      const proofs = require("../src/static.js").inspect(file, rows);
      for (const [i, proof] of proofs.entries()) {
        if (proof.status === "mismatch") fails++;
        console.log(`${f}:${rows[i].line} ${proof.status} ${rows[i].name} [${proof.risk}] ${proof.reason}`);
      }
      continue;
    }
    if (types || parsed.rows.some(r => r.overlay)) {
      const ts = require("../src/native.js").backend();
      const { checkBoundaries, moduleOf } = require("../src/boundary.js");
      const options = { strict: true, skipLibCheck: true, moduleResolution: ts.ModuleResolutionKind.Bundler,
        module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.Preserve, jsxImportSource: "@solidjs/web", types: [] };
      const api = new ts.API();
      let errors;
      try { errors = moduleOf(file) ? checkBoundaries(api, [], options, { named: [file], requireTypes: true })
        : [{ line: 1, message: "cannot find the module beside " + f }]; }
      finally { api.close(); }
      for (const d of require("../src/versions.js").checkPins(file)) errors.push({ ...d, code: "DECLARATION_VERSION" });
      for (const d of errors) console.error(f + ":" + d.line + " " + (d.code ?? "DECLARATION_MISMATCH") + " " + (d.name ? d.name + ": " : "") + d.message);
      if (errors.length) { fails += errors.length; continue; }
      if (types) { console.log(f + ": types match"); continue; }
    }
    const results = await verify(file);
    for (const r of results) {
      if (r.status === "fail") fails++;
      if (r.quiet) continue;
      process.stdout.write(`${path.relative(process.cwd(), f)}:${r.line} ${r.status === "ok" ? "ok        " : r.status === "fail" ? "MISMATCH  " : r.status === "na" ? "n/a       " : "unverified"} ${r.what}\n`);
    }
    if (record) { const at = require("../src/strict.js").writeRecord(f, results); process.stdout.write(`${path.relative(process.cwd(), at)}: recorded\n`); }
  }
  process.exit(fails ? 1 : 0);
})().catch(err => {
  console.error("rx-verify: " + err.message);
  process.exitCode = 2;
});
