// Opt-in lifecycle probes for registrations, observers and Solid computations.
// The declaration supplies the argument recipe. The fixture supplies the
// expected stimulus independently of what the implementation registers.
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const assert = require("node:assert/strict");

const asynchronous = require("./verify-async.js");
const reactive = require("./verify-reactive.js");

function candidates(exports, rows) {
  const plans = new Map();
  for (const fn of exports) {
    if (fn.kind !== "fn") continue;
    // MO-10a: a pure fn declared `instantiates`, with no arguments needed, run for the instantiation alone
    // (verify-place.js `verifyInstantiates`): selected as `{ "instantiates": true }`
    if (require("./verify-place.js").instantiationOnly(fn) && !fn.required) {
      const row = rows.find(r => r.line === fn.line && r.name === fn.name);
      if (row && !row.overlay && !row.trusted && rows.filter(r => r.name === fn.name).length === 1 && row.obligations?.length === 1 && row.obligations[0] === "exists")
        plans.set(fn.name, { kind: "instantiates", instantiates: true, names: [], ob: ["exists"], line: fn.line, fn });
      continue;
    }
    const asyncPlan = asynchronous.plan(fn);
    if (!asyncPlan && !fn.cbs.length) continue;
    const row = rows.find(r => r.line === fn.line && r.name === fn.name);
    if (!row || row.overlay || row.trusted || rows.filter(r => r.name === fn.name).length !== 1) continue;
    const names = fn.cbs.map(c => c.name);
    const ob = ["exists", ...names.map(n => "callbacks:" + n)];
    const extra = asyncPlan ?? reactive.plan(fn);
    if (extra?.kind === "accessor") ob.push("fields");
    // Only the registration exercise observes the returned disposer.
    const cleanup = !extra && row.cleanupResult && fn.ret === "cleanup () => void";
    if (cleanup) ob.push("cleanup");
    if (!row.obligations || row.obligations.length !== ob.length || !ob.every(o => row.obligations.includes(o))) continue;
    if (extra) {
      plans.set(fn.name, { ...extra, names, ob, line: fn.line });
      continue;
    }
    const ownerOnly = fn.ret === "void" && fn.inst;
    if (!ownerOnly && !cleanup && !/^(VoidFunction|\(\) => void)$/.test(fn.ret)) continue;
    const args = fn.params.map((p, i) => {
      const cb = fn.cbs.find(c => c.index === i);
      const type = p.slice(p.indexOf(":") + 1).trim();
      if (cb) return cb.handler && !cb.ref && !cb.field && /=>\s*void$/.test(type) ? cb : null;
      if (/^(Element|HTMLElement|EventTarget|Document|MediaQueryList \| undefined|string \| MediaQueryList)$/.test(type)) return "target";
      if (/^\w+\?:/.test(p)) return "omit";
      if (/^number( \| undefined)?$/.test(type)) return "number";
      return ["boolean", "string"].includes(type) ? type : null;
    });
    if (args.includes(null) || args.filter(a => a === "target").length > 1) continue;
    const events = args.includes("target");
    if (!events && (!args.includes("number") || names.length !== 1 || !fn.params.some(p => /handler \(\) => void$/.test(p)))) continue;
    plans.set(fn.name, { args, names, events, ownerOnly, ob, line: fn.line });
  }
  return plans;
}

function template(plans) {
  return Object.fromEntries([...plans].map(([name, p]) => [name, p.instantiates ? { instantiates: true } : p.recipe ?? (p.events
    ? { events: p.names.map(n => ["rx-probe", n]), owner: p.ownerOnly }
    : { timer: "timeout", owner: false })]));
}

function validate(plan, recipe) {
  assert(plan, "unsupported lifecycle declaration");
  if (plan.instantiates) return assert.deepEqual(recipe, { instantiates: true });
  if (plan.recipe) return reactive.validate(plan, recipe);
  if (plan.ownerOnly) assert(recipe.owner, "registration requires owner cleanup");
  const key = plan.events ? "events" : "timer";
  assert.deepEqual(Object.keys(recipe).sort(), ["owner", key].sort());
  assert.equal(typeof recipe.owner, "boolean");
  if (!plan.events) return assert(["interval", "timeout"].includes(recipe.timer), "unknown timer");
  assert(Array.isArray(recipe.events));
  for (const step of recipe.events) {
    assert(Array.isArray(step) && step.length === 2 && typeof step[0] === "string" && step[0] && plan.names.includes(step[1]), "invalid event step");
  }
  assert(plan.names.every(n => recipe.events.some(([, handler]) => handler === n)), "missing handler stimulus");
}

// Model DOM identity (including capture) and make listener exceptions
// synchronous so a broken callback cannot escape the verifier.
function target() {
  const listeners = [];
  const capture = options => typeof options === "boolean" ? options : !!options?.capture;
  const find = (type, fn, options) => listeners.findIndex(l => l.type === type && l.fn === fn && l.capture === capture(options));
  return {
    setPointerCapture() {},
    addEventListener(type, fn, options) {
      if (find(type, fn, options) < 0) listeners.push({ type, fn, capture: capture(options) });
    },
    removeEventListener(type, fn, options) {
      const i = find(type, fn, options);
      if (i >= 0) listeners.splice(i, 1);
    },
    emit(type) {
      for (const l of [...listeners]) if (l.type === type && listeners.includes(l))
        l.fn.call(this, { type, target: this, currentTarget: this, pointerId: 1, matches: true });
    },
    empty() { assert.equal(listeners.length, 0, "listener survived cleanup"); },
  };
}

function events() {
  const node = target(), doc = node.ownerDocument = target();
  return {
    node,
    send(type) {
      if (type.startsWith("document.")) doc.emit(type.slice(9));
      else node.emit(type);
    },
    empty() { node.empty(); doc.empty(); },
    restore() {},
  };
}

// Never wait on wall time. Advance one generation at a time, including
// newly scheduled work in the cleanup check.
function clock(recipe) {
  const pending = new Map(), saved = new Map();
  let id = 0;
  for (const kind of ["Timeout", "Interval"]) {
    for (const prefix of ["set", "clear"]) {
      const key = prefix + kind;
      saved.set(key, globalThis[key]);
      globalThis[key] = prefix === "set"
        ? (fn, delay, ...args) => { pending.set(++id, { kind, fn, delay, args }); return id; }
        : handle => pending.delete(handle);
    }
  }
  return {
    send() {
      for (const [handle, task] of [...pending]) {
        assert.equal(task.kind.toLowerCase(), recipe.timer);
        assert.equal(task.delay, 10);
        if (task.kind === "Timeout") pending.delete(handle);
        task.fn(...task.args);
      }
    },
    empty() { assert.equal(pending.size, 0, "timer survived cleanup"); },
    restore() { for (const [k, value] of saved) globalThis[k] = value; },
  };
}

function exercise(s, fn, plan, recipe, owner, cancelEarly) {
  const driver = plan.events ? events() : clock(recipe);
  const calls = [];
  let dispose, tracked = false;
  try {
    const values = { target: driver.node, number: 10, boolean: false, string: "rx-probe", omit: undefined };
    const args = plan.args.map(a => typeof a === "string" ? values[a] : () => {
      if (s.getObserver()) tracked = true;
      calls.push(a.name);
    });
    const release = s.createRoot(stop => { dispose = stop; return fn(...args); });
    if (!plan.ownerOnly) assert.equal(typeof release, "function", "missing disposer");
    assert.deepEqual(calls, [], "handler fired during registration");
    const expected = [];
    const steps = recipe.events ?? Array(recipe.timer === "interval" ? 2 : 1).fill(["tick", plan.names[0]]);
    if (!cancelEarly) for (const [type, handler] of steps) {
      driver.send(type);
      expected.push(handler);
      assert.deepEqual(calls, expected, "unexpected callback delivery for " + type);
    }
    if (owner) { dispose(); dispose = undefined; }
    else release();
    driver.empty();
    for (const [type] of steps) driver.send(type);
    if (dispose) { dispose(); dispose = undefined; }
    driver.empty();
    assert.deepEqual(calls, expected, "callback after cleanup");
    assert(!tracked, "handler called inside tracking");
  } finally {
    try { dispose?.(); } finally { driver.restore(); }
  }
}

async function run(file, fixture, plans) {
  if ([".mjs", ".js"].some(ext => fs.existsSync(fixture.slice(0, -5) + ext))) throw new Error("manual probe already exists for " + file);
  const entries = Object.entries(JSON.parse(fs.readFileSync(fixture, "utf8")));
  assert(entries.length, "no lifecycle probes selected");
  for (const [name, recipe] of entries) validate(plans.get(name), recipe);
  const js = require("./beside.js").jsOf(file);
  assert(js && !file.split(path.sep).includes("rx-types"), "expected adjacent JS");
  const s = await import(pathToFileURL(require.resolve("solid-js", { paths: [path.dirname(js)] })).href);
  assert.equal(typeof s.getObserver, "function", "requires Solid with getObserver");
  // what the module looks for as it loads (verify-place.js `recordBrowserLookups`), for the instantiation check
  const loading = require("./verify-place.js").recordBrowserLookups(pathToFileURL(require.resolve("solid-js", { paths: [path.dirname(js)] })).href);
  let mod;
  try { mod = await import(pathToFileURL(js).href); } finally { loading.stop(); }
  const sources = entries.some(([name]) => plans.get(name).kind === "subscription")
    ? await import(pathToFileURL(fixture.replace(/\.probe\.json$/, ".source.mjs")).href) : {};
  // Keep probes sequential. Some install a temporary clock or observer.
  const results = [];
  for (const [name, recipe] of entries) {
    const plan = plans.get(name);
    const result = { line: plan.line, ob: plan.ob };
    try {
      if (plan.instantiates) {
        const r = await require("./verify-place.js").verifyInstantiates({ x: plan.fn, fn: mod[name], args: () => [], resolve: pathToFileURL(require.resolve("solid-js", { paths: [path.dirname(js)] })).href, loaded: loading.looked });
        results.push({ ...result, status: r.status, what: r.what });
        continue;
      }
      if (plan.async) {
        await asynchronous.exercise(s, mod[name], plan.kind, clock);
        results.push({ ...result, status: "ok", what: name + ": async " + plan.kind });
        continue;
      }
      if (plan.recipe) {
        reactive.exercise(s, mod[name], plan, recipe, sources[name]);
        results.push({ ...result, status: "ok", what: name + ": " + plan.kind + " delivery and cleanup" });
        continue;
      }
      for (const owner of plan.ownerOnly ? [true] : recipe.owner ? [false, true] : [false]) {
        exercise(s, mod[name], plan, recipe, owner, false);
        exercise(s, mod[name], plan, recipe, owner, true);
      }
      results.push({ ...result, status: "ok", what: name + ": delivery outside tracking, cancellation and disposal" + (recipe.owner ? " including owner cleanup" : "") });
    } catch (e) {
      results.push({ ...result, status: "fail", what: name + ": " + (e?.message ?? String(e)) });
    }
  }
  return results;
}
module.exports = { candidates, template, run };
