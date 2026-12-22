// The built package as an app takes it (after `npm run build`, and the compiler's Node-API build in ../compiler): the
// browser build (the `browser` condition) and the server build (`node`) export the runtime, and a program compiled
// for ssr by the crate renders on the server build over the Solid release this package names.
// Usage: node test.mjs
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const tmp = path.join(here, ".test"); rmSync(tmp, { recursive: true, force: true }); mkdirSync(path.join(tmp, "node_modules/@reactivescript"), { recursive: true });
symlinkSync(here, path.join(tmp, "node_modules/@reactivescript/runtime"));
for (const d of ["solid-js", "@solidjs", "seroval", "seroval-plugins"]) symlinkSync(path.join(here, "node_modules", d), path.join(tmp, "node_modules", d));
let fail = 0;
const check = (name, ok, detail = "") => { if (!ok) fail++; console.log(`${ok ? "✓" : "✗"} ${name}${detail ? `: ${detail}` : ""}`); };
try {
  const probe = `import("@reactivescript/runtime").then(m => console.log(Object.keys(m).sort().join(",")))`;
  for (const [cond, build] of [["browser", "web"], ["node", "server"]]) {
    const keys = execFileSync(process.execPath, ["--conditions=" + cond, "--input-type=module", "-e", probe], { cwd: tmp }).toString().trim();
    check(`${build} build (${cond})`, keys.includes("createApp"), keys);
    // Guard both runtimes against impure conversion hooks, including through untyped JS.
    const scalars = `
      import assert from "node:assert/strict";
      import { createApp } from "@reactivescript/runtime";
      const b = createApp({ root: null }).b;
      assert.deepEqual(["3", "-5"].map(b.Number).map(b.Math.abs).map(b.String), ["3", "5"]);
      assert.equal(b.String(), "");
      assert.equal(b.String(undefined), "undefined");
      assert.equal(b.Number(), 0);
      assert.equal(b.Boolean("false"), true);
      assert.equal(b.String(b.Math.max()), "-Infinity");
      assert.equal(b.Math.min(), b.Infinity);
      assert(Number.isNaN(b.NaN));
      assert.equal(b.Math.random, undefined);
      assert(Object.isFrozen(b.Math));
      const hooks = [];
      const x = { valueOf() { hooks.push(1); }, toString() { hooks.push(2); }, [Symbol.toPrimitive]() { hooks.push(3); } };
      for (const fn of [b.String, b.Number, b.Math.abs, b.Math.min, b.Math.max]) assert.throws(() => fn(x), TypeError);
      assert(Object.isFrozen(b.Number));
      for (const test of ["isInteger", "isSafeInteger", "isFinite", "isNaN"]) {
        for (const value of [x, "3", 0, -0, 0.5, 2 ** 53, NaN, Infinity, null, undefined]) {
          assert.equal(b.Number[test](value), Number[test](value), test);
        }
      }
      assert.deepEqual(hooks, []);
    `;
    execFileSync(process.execPath, ["--conditions=" + cond, "--input-type=module", "-e", scalars], { cwd: tmp });
    check(`${build} keeps numeric and display operations independent of object hooks`, true);
    const locals = `
      import assert from "node:assert/strict";
      import { createApp } from "@reactivescript/runtime";
      const { local, localRecord } = createApp({ root: null });
      let calls = 0;
      const shared = local(() => ++calls);
      const key = Symbol();
      const panic = new Error("broken detail");
      const card = localRecord({ detail() { throw panic; }, [key]: shared, total: () => shared() + 2 });
      assert.equal(card.total, 3);
      assert.equal(card[key], 1);
      assert.equal(calls, 1);
      assert(Object.isFrozen(card));
      assert.deepEqual(Object.keys(card), ["detail", "total"]);
      assert.throws(() => card.detail, error => error === panic);
    `;
    execFileSync(process.execPath, ["--conditions=" + cond, "--input-type=module", "-e", locals], { cwd: tmp });
    check(`${build} shares an intermediate result and throws a field's panic only at its read`, true);
    const roundTrip = `
      import { createApp } from "@reactivescript/runtime";
      const app = createApp({ root: null });
      const cb = function (n) { this.count += n; return 42; };
      const client = { count: 0, listener: app.voided(cb) };
      const entries = new Set([client.listener]);
      console.log(client.listener(2) === undefined && client.count === 2 &&
        app.voided(cb) === client.listener && entries.delete(app.voided(client.listener)));
    `;
    const stable = execFileSync(process.execPath, ["--conditions=" + cond, "--input-type=module", "-e", roundTrip], { cwd: tmp });
    check(`${build} keeps a void callback's identity after a host returns it`, stable.toString().trim() === "true");
  }
  // A setup call with a peek and a ref must retain the ref even when a
  // later update invalidates the memo that sampled the peek (Formisch).
  const setupProbe = `
    import { createApp } from "@reactivescript/runtime";
    import { createRoot, createSignal, flush } from "solid-js";
    const app = createApp({ root: null });
    let made = 0;
    const { dispose, instance, setPath } = createRoot(stop => {
      const [path, setPath] = createSignal("first");
      const instance = app.instance(() => [
        app.memo(null, () => path().toUpperCase()), app.untrack(path)
      ], ([name, initial]) => { made++; return { name, initial }; });
      return { dispose: stop, instance, setPath };
    });
    const captured = instance();
    if (captured.name() !== "FIRST") throw Error("wrong initial name");
    setPath("last");
    flush();
    if (instance() !== captured || captured.initial !== "first" || captured.name() !== "LAST" || made !== 1)
      throw Error("setup ref or initial argument changed lifetime");
    dispose();
    // A package factory can also be invoked directly by host code.
    const factory = app.instance(() => [42], ([n]) => n);
    if (factory() !== 42) throw Error("ownerless factory");
  `;
  const setupRun = spawnSync(process.execPath, ["--conditions=browser", "--conditions=development", "--input-type=module", "-e", setupProbe], { cwd: tmp, encoding: "utf8" });
  check("setup refs stay live and ownerless factories install no effects", setupRun.status === 0 && !setupRun.stderr.includes("NO_OWNER_EFFECT"), setupRun.stderr);
  // DV-35: an action an effect launches at mount holds what it writes, not the next write in the page (Solid 2.0.5 held it).
  const launchProbe = `
    import { createApp } from "@reactivescript/runtime";
    import { createRenderEffect, createRoot, createSignal, flush } from "solid-js";
    const app = createApp({ root: null });
    let end, shown = "";
    const tick = async () => { await new Promise(r => setTimeout(r, 0)); flush(); };
    const { setOther } = createRoot(() => {
      const [other, setOther] = createSignal(0);
      const save = app.action(function* () { yield new Promise(r => { end = r; }); });
      app.effect(0, () => [], () => { save(); });
      createRenderEffect(() => other(), v => { shown = String(v); });
      return { setOther };
    });
    await tick(); setOther(1); await tick();
    const during = shown; end(); await tick();
    console.log(during + " " + shown);
  `;
  for (const cond of ["development", "production"]) {
    const r = spawnSync(process.execPath, ["--conditions=browser", "--conditions=" + cond, "--input-type=module", "-e", launchProbe], { cwd: tmp, encoding: "utf8" });
    check(`an action launched at mount holds no other write (${cond})`, r.stdout.trim() === "1 1", r.stdout.trim() + r.stderr.slice(0, 300));
  }
  // What a setup call's arguments make, and the owner they are handed, live as long as the component (2026-12-16): a change of
  // a value an argument peeked disposed them (Solid Primitives' createSubRoot, createDisposable, createSharedRoot).
  const ownerProbe = (server) => `
    import { createApp } from "@reactivescript/runtime";
    import { createRoot, createSignal, flush, getOwner, NotReadyError, onCleanup, runWithOwner } from "solid-js";
    const app = createApp({ root: null });
    const log = [];
    const { dispose, setPath, made } = createRoot(stop => {
      const [path, setPath] = createSignal("first");
      const inst = app.instance(() => [getOwner(), app.untrack(path)], ([owner, at]) => {
        runWithOwner(owner, () => onCleanup(() => log.push("disposed")));
        const ref = () => at;
        log.push("made " + at);
        return ref;
      });
      inst();
      return { dispose: stop, setPath, made: [app.made(inst), app.made(inst), inst()] };
    });
    flush();
    if (made[0] !== made[1] || made[0] !== made[2] || made[0]() !== "first") throw Error("a ref result is the accessor the call gave");
    ${server ? "" : `setPath("last"); flush();`}
    if (log.join() !== "made first") throw Error("after a peeked change: " + log);
    dispose();
    flush();
    if (log.join() !== "made first,disposed") throw Error("after the component: " + log);
    // With no owner: made as it is written, once; by its accessor when a value was missing; a failure is the caller's.
    let calls = 0, ready = ${server};
    const late = app.instance(() => { if (!ready) throw new NotReadyError({}); return [7]; }, ([n]) => { calls++; return n; });
    if (calls !== ${server ? 1 : 0}) throw Error("made without its value");
    ready = true;
    if (late() !== 7 || late() !== 7 || calls !== 1) throw Error("made " + calls + " times");
    let failed;
    try { app.instance(() => [1], () => { throw Error("no"); })(); } catch (e) { failed = e.message; }
    if (failed !== "no") throw Error("the factory's failure: " + failed);
  `;
  for (const side of ["browser", "server"]) {
    const run = spawnSync(process.execPath, [...(side === "browser" ? ["--conditions=browser"] : ["--conditions=node"]), "--conditions=development", "--input-type=module", "-e", ownerProbe(side === "server")], { cwd: tmp, encoding: "utf8" });
    check(`what a setup call's arguments own outlives a peeked change, and a factory called with no owner is made once (${side})`, run.status === 0 && !/NO_OWNER/.test(run.stderr), run.stderr);
  }
  const { app: compile } = createRequire(import.meta.url)("../compiler/index.js");
  // Keep one host app alive across many mounts. Its scenario-only lookup
  // must never hold on to a disposed library instance.
  writeFileSync(path.join(tmp, "counter.rx"), [
    "export fn createCounter(initial: number) {",
    "  source count := initial",
    "  action inc() { count := count + 1 }",
    "  { count, inc }",
    "}",
  ].join("\n"));
  const counter = JSON.parse(compile(path.join(tmp, "counter.rx"), "dom", "@solidjs/web", false, true));
  const generated = Object.values(counter.modules)[0].code;
  check("native factories omit harness registration", !generated.includes("__rt.reg("));
  writeFileSync(path.join(tmp, "counter.mjs"), generated);
  writeFileSync(path.join(tmp, "dispose.mjs"), `
import mod from "./counter.mjs";
import { createApp } from "@reactivescript/runtime";
import { createRoot } from "solid-js";
const app = createApp({ root: null });
const { createCounter } = mod(app);
for (let i = 0; i < 100; i++) {
  const dispose = createRoot(stop => { createCounter(i); return stop; });
  dispose();
}
const retained = ["count", "inc"].filter(name => {
  try { return !!app.lookup(name); } catch { return false; }
});
console.log(JSON.stringify(retained));
`);
  const retained = execFileSync(process.execPath, ["--conditions=browser", "dispose.mjs"], { cwd: tmp }).toString().trim();
  check("the application keeps no scenario references to disposed factory instances", retained === "[]", retained);
  // Disposal releases registrations. Started work and teardown launches finish.
  writeFileSync(path.join(tmp, "lifetime.mjs"), `
import assert from "node:assert/strict";
import { createApp, onEffectCleanup } from "@reactivescript/runtime";
import { createRoot, createSignal, flush } from "solid-js";
const app = createApp({ root: null });
const log = [];
const [input, change] = createSignal(0);
let finish, child, handler, parent, exit, work;
const pending = new Promise(resolve => { finish = resolve; });
const dispose = createRoot(stop => {
  parent = app.action(function* () { yield pending; log.push("parent"); });
  exit = createRoot(remove => {
    handler = app.task(function* () { yield pending; log.push('handler'); });
    child = app.action(function* () { log.push("begin"); yield pending; log.push("child"); });
    app.effect(1, () => [input()], ([i]) => {
      assert(onEffectCleanup(() => log.push("release " + i)));
      assert(onEffectCleanup(() => log.push("other " + i)));
      return () => log.push("explicit " + i);
    });
    return remove;
  });
  return stop;
});
flush();
change(1); flush();
work = [child(), parent(), handler()];
exit(); flush();
finish();
await Promise.all(work);
await child();
assert.deepEqual(log, ["explicit 0", "other 0", "release 0", "begin", "explicit 1", "other 1", "release 1", "child", "parent", "handler", "begin", "child"]);
assert.equal(onEffectCleanup(() => {}), false);
dispose();
`);
  for (const mode of ["development", "production"]) {
    execFileSync(process.execPath, ["--conditions=browser", "--conditions=" + mode, "lifetime.mjs"], { cwd: tmp });
    check(mode + " scoped registrations drain once and actions and handlers finish after disposal", true);
  }
  // EF-5a: what an apply block acquires, however many times and through whatever callback, is released when its inputs
  // change and when the owner goes; what an action launched there acquires is the action's; a setup and a cleanup that
  // both throw report both.
  writeFileSync(path.join(tmp, "collect.mjs"), `
import { createApp } from "@reactivescript/runtime";
import { createRoot, createSignal, flush } from "solid-js";
const app = createApp({ root: null });
const live = new Set(), log = [];  // a Set: the action's two acquisitions show as one "action"
const start = n => { live.add(n); return () => { live.delete(n); log.push("stop " + n); }; };
const keep = app.action(function* () { app.acquire(() => start("action"), "manual"); });
const [names, setNames] = createSignal(["a", "b"]);
const dispose = createRoot(stop => {
  app.effect(1, () => [names()], ([ns]) => { ns.forEach(n => app.acquire(() => start(n))); keep(); });
  return stop;
});
flush();
const first = [...live].sort().join();
setNames(["c"]); flush();
const second = [...live].sort().join();
dispose();
let both = "";
const dispose2 = createRoot(stop => {
  app.effect(1, () => [], () => {
    app.acquire(() => () => { throw new Error("cleanup"); });
    throw new Error("apply");
  });
  return stop;
});
try { flush(); } catch (e) { both = e instanceof AggregateError ? e.errors.map(x => x.message).join("+") : e.message; }
dispose2();
console.log(JSON.stringify({ first, second, after: [...live].sort().join(), both }));
`);
  for (const mode of ["development", "production"]) {
    const r = spawnSync(process.execPath, ["--conditions=browser", "--conditions=" + mode, "collect.mjs"], { cwd: tmp, encoding: "utf8" });
    const want = '{"first":"a,action,b","second":"action,c","after":"action","both":"apply+cleanup"}';
    check(`${mode}: an apply's acquisitions are its own, an action's are the action's, and two failures are both reported`, r.stdout.trim() === want, r.stdout.trim() === want ? "" : r.stdout.trim() + r.stderr.slice(0, 400));
  }
  // EF-2: comparing inputs may read host getters backed by Solid signals.
  writeFileSync(path.join(tmp, "inputs.mjs"), `
import { createApp } from "@reactivescript/runtime";
import { createRoot, createSignal, flush, OBSERVE } from "solid-js";
const app = createApp({ root: null });
const diagnostics = [];
OBSERVE?.diagnostics.subscribe(e => diagnostics.push(e.code));
const calls = [];
const [version, update] = createSignal(0);
const [nested] = createSignal(42);
const dispose = createRoot(stop => {
  app.effect(1, () => {
    version();
    return [{ get field() { return nested(); } }];
  }, () => {
    calls.push("add");
    return () => calls.push(nested());
  });
  return stop;
});
flush();
update(1);
flush();
dispose();
console.log(JSON.stringify({ calls, diagnostics }));
`);
  const effects = execFileSync(process.execPath, ["--conditions=browser", "--conditions=development", "inputs.mjs"], { cwd: tmp }).toString().trim();
  check("effect comparison and cleanup read nested getters untracked", effects === '{"calls":["add",42],"diagnostics":[]}', effects);
  // EF-2b: the first write may occur before the first scheduled apply.
  writeFileSync(path.join(tmp, "changes.mjs"), `
import { createApp } from "@reactivescript/runtime";
import { createRoot, createSignal, flush } from "solid-js";
const app = createApp({ root: null });
const [step, set] = createSignal(0);
const calls = [];
const dispose = createRoot(stop => {
  app.effectChanges(1, () => [{ n: Math.floor(step() / 2) }], ([x]) => {
    calls.push(x.n);
    return () => calls.push(-x.n);
  });
  return stop;
});
set(2);
flush();
set(3);
flush();
set(4);
flush();
dispose();
console.log(JSON.stringify(calls));
`);
  const changes = execFileSync(process.execPath, ["--conditions=browser", "changes.mjs"], { cwd: tmp }).toString().trim();
  check("change effects retain pre-flush writes and release only changed registrations", changes === "[1,-1,2,-2]", changes);
  // A callback invoked during setup or cleanup can synchronously dispose its owner.
  writeFileSync(path.join(tmp, "reentrant.mjs"), `
import { createApp } from "@reactivescript/runtime";
import { createRoot, createSignal, flush } from "solid-js";
const app = createApp({ root: null });
const calls = [];
const [read, write] = createSignal(0);
createRoot(stop => {
  app.effectChanges(1, () => [read()], () => {
    calls.push("start");
    stop();
    return () => calls.push("released");
  });
});
flush();
write(1);
flush();
createRoot(stop => {
  app.effect(1, () => [read()], ([value]) => {
    calls.push(value);
    return () => { calls.push("stop"); stop(); };
  });
});
flush();
write(2);
flush();
console.log(JSON.stringify(calls));
`);
  const reentrant = execFileSync(process.execPath, ["--conditions=browser", "reentrant.mjs"], { cwd: tmp }).toString().trim();
  check("disposal during setup releases late cleanup and disposal during cleanup prevents replacement",
    reentrant === '["start","released",1,"stop"]', reentrant);
  // A snapshot of a changed row can be a new object on every read.
  writeFileSync(path.join(tmp, "identity.mjs"), `
import { createApp } from "@reactivescript/runtime";
import { createRoot, flush, untrack } from "solid-js";
const app = createApp({ root: null });
const row = { count: 0 };
const [rows, write] = createRoot(() => app.source("rows", [row, { count: 0 }]));
const first = untrack(() => rows()[0]);
const original = app.eq(first, row);
const distinct = !app.eq(first, untrack(() => rows()[1]));
write.path([0, "count"], 1);
flush();
console.log(JSON.stringify([original, distinct, untrack(() => rows()[0].count), app.eq(first, first)]));
`);
  const identity = execFileSync(process.execPath, ["--conditions=browser", "identity.mjs"], { cwd: tmp }).toString().trim();
  check("store identity survives wrapping and self-comparison after a path write", identity === "[true,true,1,true]", identity);
  // Disposing a row inside a parent computation runs cleanup under that
  // computation's owner. The cleanup itself is an imperative callback.
  writeFileSync(path.join(tmp, "cleanup.mjs"), `
import { createApp } from "@reactivescript/runtime";
import { createRoot, createSignal, flush, OBSERVE } from "solid-js";
const app = createApp({ root: null });
const diagnostics = [];
OBSERVE?.diagnostics.subscribe(e => diagnostics.push(e.code));
const calls = [];
const [name, set] = createSignal("a");
const remove = app.action(function* (key) { calls.push(key); });
const dispose = createRoot(stop => {
  app.effect(1, () => [name()], ([key]) => () => remove(key));
  return stop;
});
flush();
set("b");
flush();
createRoot(stop => { dispose(); stop(); });
flush();
console.log(JSON.stringify({ calls, diagnostics }));
`);
  const cleanup = execFileSync(process.execPath, ["--conditions=browser", "--conditions=development", "cleanup.mjs"], { cwd: tmp }).toString().trim();
  check("effect teardown can call actions during owned disposal", cleanup === '{"calls":["a","b"],"diagnostics":[]}', cleanup);
  // AC-1m (R-h): an action holds its writes until it ends. When it awaits a promise that settles only at a commit
  // (resolved from an effect, as a router's navigate is) and a held write mounts a reader of what that promise waits
  // on, the two transitions join and each waits for the other. A promise marked Symbol.for("rx.settlesAtCommit") is a
  // commit point of the action instead. No router here: a "location" whose effect settles go()'s promise, and a branch
  // shown by the action's write that reads the location ("reads") or not ("text"). The unmarked control stalls.
  writeFileSync(path.join(tmp, "commit.mjs"), `
import { createApp } from "@reactivescript/runtime";
import { createRoot, createSignal, createMemo, createEffect, createRenderEffect, flush } from "solid-js";
const [variant, mark, via] = process.argv.slice(2);
const app = createApp({ root: null });
const [shown, setShown] = createSignal(false);
const [loc, setLoc] = createSignal(0);
let waiters = [];
const log = [];
createRoot(() => {
  createEffect(() => loc(), v => { const w = waiters; waiters = []; w.forEach(r => r(v)); });
  const view = createMemo(() => shown() ? (variant === "reads" ? "link@" + loc() : "text") : "none");
  createRenderEffect(view, v => { log.push("render " + v); });
});
flush();
const go = n => { queueMicrotask(() => setLoc(n)); const p = new Promise(r => waiters.push(r)); if (mark === "marked") p[Symbol.for("rx.settlesAtCommit")] = true; return p; };
const inner = app.action(function* () {
  if (via !== "direct") yield Promise.resolve();
  if (via === "return-mark") return go(1);
  const v = yield go(1);
  if (via === "reject" || via === "return-reject") throw new Error("after commit");
  return v;
}, true);
const middle = app.action(function* () {
  if (via === "return-action" || via === "return-reject") return inner();
  return yield inner();
}, true);
const act = app.action(function* () {
  setShown(true);
  let v;
  try {
    v = yield (via === "chain" || via === "return-action" || via === "return-reject" ? middle() : via === "settle" ? app.settle(inner(), () => false, () => 0) : via ? inner() : go(1));
  } catch (e) { log.push("rejected " + e.message); }
  log.push("went " + v);
  setShown(false);
  try { yield app.settle(Promise.reject(new Error("no")), () => false, () => 0); } catch (e) { log.push("caught " + e.message); }
  return "done";
});
let out = "stalled";
act().then(v => { out = v; });
setTimeout(() => { flush(); console.log(out + " " + log.join(",")); process.exit(0); }, 200);
`);
  const commit = (variant, mark, via = "") => execFileSync(process.execPath, ["--conditions=browser", "--conditions=development", "commit.mjs", variant, mark, via], { cwd: tmp }).toString().trim();
  for (const variant of ["reads", "text"]) {
    const r = commit(variant, "marked");
    check(`AC-1m: an action's await of a commit-settled promise commits its writes (${variant})`, r.startsWith("done ") && r.includes("went 1") && r.includes("caught no") && r.endsWith("render none"), r);
  }
  for (const via of ["direct", "late", "chain", "settle", "reject", "return-mark", "return-action", "return-reject"]) {
    const r = commit("reads", "marked", via);
    const expected = via === "reject" || via === "return-reject" ? "rejected after commit" : "went 1";
    check(`AC-1m: waiting actions also commit (${via})`, r.startsWith("done ") && r.includes(expected) && r.endsWith("render none"), r);
  }
  const ordinary = commit("text", "plain", "late");
  check("AC-1m: awaiting an ordinary action keeps the outer writes held", ordinary === "done render none,went 1,caught no,render none", ordinary);
  const control = commit("reads", "plain");
  check("AC-1m control: the same await of an unmarked promise stalls (the deadlock the mark breaks)", control.startsWith("stalled"), control);
  const textControl = commit("text", "plain");
  check("AC-1m control: an unmarked await whose writes mount no reader completes, its writes held to the end", textControl === "done render none,went 1,caught no,render none", textControl);
  // A caller that starts waiting after the child has resumed must not see its previous commit point.
  writeFileSync(path.join(tmp, "late-commit.mjs"), `
import { createApp } from "@reactivescript/runtime";
import { createRoot, createSignal, createRenderEffect, flush } from "solid-js";
const app = createApp({ root: null });
const frames = [];
const [state, set] = createSignal("init");
createRoot(() => createRenderEffect(state, v => { frames.push(v); }));
flush();
const gate = Promise.withResolvers(), resumed = Promise.withResolvers();
const next = Promise.withResolvers();
next.promise[Symbol.for("rx.settlesAtCommit")] = true;
const point = Promise.resolve();
point[Symbol.for("rx.settlesAtCommit")] = true;
const child = app.action(function* () {
  yield point;
  resumed.resolve();
  yield gate.promise;
  if (process.argv[3]) yield next.promise;
}, true);
const middle = app.action(function* () {
  if (process.argv[2] === "await") return yield child();
  return child();
}, true);
const pending = process.argv[2] === "direct" ? child() : middle();
await resumed.promise;
const outer = app.action(function* () {
  set("busy");
  yield pending;
  set("done");
}, true);
const result = outer();
await new Promise(setImmediate);
flush();
if (frames.join(",") !== "init") throw new Error("late commit: " + frames);
gate.resolve();
await new Promise(setImmediate);
flush();
next.resolve();
await result;
flush();
console.log(frames.join(","));
`);
  for (const through of ["direct", "return", "await"]) {
    const run = (...args) => execFileSync(process.execPath, ["--conditions=browser", "--conditions=development", "late-commit.mjs", through, ...args], { cwd: tmp }).toString().trim();
    const frames = run();
    check(`AC-1m: late caller ignores an earlier commit (${through})`, frames === "init,done", frames);
    const again = run("again");
    check(`AC-1m: late caller observes the next commit (${through})`, again === "init,busy,done", again);
  }
  // RG-7b: when an eager primitive reads a pending option in a provider,
  // retry only the provider. Once ready it owns cleanup like any other view.
  writeFileSync(path.join(tmp, "provider.mjs"), `
import { createRoot, createSignal, createMemo, onCleanup, flush, untrack, OBSERVE, NotReadyError } from "solid-js";
import { createApp } from "@reactivescript/runtime";
const app = createApp({ root: null });
const diagnostics = [];
OBSERVE?.diagnostics.subscribe(e => diagnostics.push(e.code));
const events = [];
let arrive, result;
const [read, set] = createSignal(1);
const stop = createRoot(dispose => {
  const pending = createMemo(() => new Promise(resolve => arrive = resolve));
  result = app.providerScope(() => {
    events.push("attempt");
    const value = pending();
    events.push("ready");
    onCleanup(() => events.push("cleanup"));
    return [value, read()];
  });
  return dispose;
});
flush();
let waiting = false;
try { untrack(result); } catch (e) { if (!(e instanceof NotReadyError)) throw e; waiting = true; }
arrive("ok");
await new Promise(resolve => setTimeout(resolve));
flush();
set(2);
flush();
const value = untrack(result);
stop();
console.log(JSON.stringify({ waiting, value, events, diagnostics }));
`);
  const provider = execFileSync(process.execPath, ["--conditions=browser", "--conditions=development", "provider.mjs"], { cwd: tmp }).toString().trim();
  check("a pending provider retries in place and disposes once", provider === '{"waiting":true,"value":["ok",1],"events":["attempt","attempt","ready","cleanup"],"diagnostics":[]}', provider);
  // RG-4c: JSX children may be supplied directly by a Solid host.
  writeFileSync(path.join(tmp, "slot.rx"), [
    "component Slot(props: { children?: View }) {",
    "  { children } = props",
    "  <span>{children}</span>",
    "}",
    "export component Pass(props: { children?: View }) { <Slot {...props} /> }",
  ].join("\n"));
  const slot = JSON.parse(compile(path.join(tmp, "slot.rx"), "ssr", "@solidjs/web", false, true));
  writeFileSync(path.join(tmp, "slot.mjs"), Object.values(slot.modules)[0].code);
  writeFileSync(path.join(tmp, "children.mjs"), `
import lib from "./slot.mjs";
import { createApp } from "@reactivescript/runtime";
const app = createApp();
let html = "";
app.stream(() => {
  const { Pass } = lib(app);
  return [Pass({ children: ["Trigger ", "one"] }), Pass({})];
}, { write: s => { html += s; }, end: () => console.log(html) });
`);
  const children = execFileSync(process.execPath, ["children.mjs"], { cwd: tmp }).toString();
  const text = children.replace(/<script[\s\S]*?<\/script>|<[^>]*>/g, "").trim();
  check("forwarded JSX children keep mixed text and omit missing children", text === "Trigger one", text.slice(0, 100));
  const out = JSON.parse(compile(path.resolve(here, "../examples/todo.rx"), "ssr"));
  writeFileSync(path.join(tmp, "todo.mjs"), Object.values(out.modules)[0].code);
  writeFileSync(path.join(tmp, "ssr.mjs"), `import main from "./todo.mjs";\nimport { createApp } from "@reactivescript/runtime";\nconst app = createApp(); let html = "";\napp.stream(main(app), { write: s => { html += s; }, end: () => console.log(html) });\n`);
  const html = execFileSync(process.execPath, ["ssr.mjs"], { cwd: tmp }).toString();
  check("todo.rx rendered on the server build", /<main _hk=[^>]*>.*0<!--\/--> left/.test(html), html.slice(0, 120));
  // the server warns, once, when a stream's first chunk has markup and no hydration key: the compiled modules render
  // with another copy of Solid than the runtime (a bundler inlined one). Two requests each way: with the one copy
  // nothing is said; with the compiled module on its own solid-js and @solidjs/web the page has no keys, and the
  // warning comes once. A second @solidjs/web alone, over the same solid-js, still keys: it is solid-js's copy that counts.
  const twice = `import main from "./todo.mjs";\nimport { createApp } from "@reactivescript/runtime";\nfor (let i = 0; i < 2; i++) { const app = createApp(); let html = ""; app.stream(main(app), { write: s => { html += s; }, end: () => console.log(/_hk=/.test(html) ? "keyed" : "unkeyed") }); }\n`;
  const warnings = r => (r.stderr.match(/\[reactivescript\] the server's first chunk has markup but no hydration keys/g) ?? []).length;
  writeFileSync(path.join(tmp, "twice.mjs"), twice);
  const one = spawnSync(process.execPath, ["twice.mjs"], { cwd: tmp, encoding: "utf8" });
  check("one copy of Solid: the stream is keyed and nothing is warned", one.stdout.trim() === "keyed\nkeyed" && warnings(one) === 0, one.stdout + one.stderr);
  for (const [name, copied, keyed, warned] of [["a second @solidjs/web over the same solid-js still keys: no warning", ["@solidjs/web"], "keyed\nkeyed", 0], ["a second copy of Solid: no keys, and the warning once for the process", ["@solidjs/web", "solid-js"], "unkeyed\nunkeyed", 1]]) {
    const dup = path.join(tmp, "dup"); rmSync(dup, { recursive: true, force: true }); mkdirSync(path.join(dup, "node_modules/@solidjs"), { recursive: true });
    for (const d of copied) cpSync(path.join(here, "node_modules", d), path.join(dup, "node_modules", d), { recursive: true, dereference: true });
    writeFileSync(path.join(dup, "todo.mjs"), Object.values(out.modules)[0].code); writeFileSync(path.join(dup, "twice.mjs"), twice);
    const r = spawnSync(process.execPath, ["twice.mjs"], { cwd: dup, encoding: "utf8" });
    check(name, r.stdout.trim() === keyed && warnings(r) === warned && (!warned || (/different copies \(solid-js/.test(r.stderr) && /may not be able to hydrate/.test(r.stderr))), (r.stdout + r.stderr).slice(0, 300));
  }
  // CP-4d: a ?rx-lib component rendered on the server outside a request throws, unless the host passes the app
  writeFileSync(path.join(tmp, "lib.rx"), "export component Hello() {\n  <b>hi</b>\n}\n");
  const lib = JSON.parse(compile(path.join(tmp, "lib.rx"), "ssr", "@solidjs/web", false, true));
  writeFileSync(path.join(tmp, "lib.mjs"), lib.modules[Object.keys(lib.modules).find(k => k.endsWith("lib.rx"))].code);
  writeFileSync(path.join(tmp, "host.mjs"), `import pages from "./lib.mjs";\nimport { components, createApp } from "@reactivescript/runtime";\nlet threw = "";\ntry { components(pages).Hello({}); } catch (e) { threw = String(e.message); }\nlet ok = true;\ntry { components(pages, createApp()).Hello({}); } catch (e) { ok = String(e.message); }\nconsole.log(JSON.stringify({ threw, ok }));\n`);
  const host = JSON.parse(execFileSync(process.execPath, ["host.mjs"], { cwd: tmp }).toString());
  check("a ?rx-lib component rendered on the server outside a request throws (CP-4d)", /outside a request/.test(host.threw), host.threw);
  check("the same with the app passed renders", host.ok === true, String(host.ok));
  // CP-4e: a JS host's call into an .rx module's functions runs under the app rendering it — on the server the stream's
  // app, and outside any render or request it throws; on the client the app of a CP-4d component above the call (each
  // app makes its module instance once), else the page's one app; a CP-4d component with no app passed renders under
  // the app above it the same way
  writeFileSync(path.join(tmp, "fns.rx"), "export fn count(): number => 7\nexport component Hello() {\n  {count()}\n}\n");
  for (const [target, file] of [["ssr", "fns-server.mjs"], ["dom", "fns-web.mjs"]]) {
    const o = JSON.parse(compile(path.join(tmp, "fns.rx"), target, "@solidjs/web", false, true));
    writeFileSync(path.join(tmp, file), o.modules[Object.keys(o.modules).find(k => k.endsWith("fns.rx"))].code);
  }
  writeFileSync(path.join(tmp, "fns-ssr.mjs"), `import lib0 from "./fns-server.mjs";
import { createApp, components, functions } from "@reactivescript/runtime";
const seen = []; const lib = rt => { seen.push(rt); return lib0(rt); };
let threw = ""; try { functions(lib).count(); } catch (e) { threw = e.message; }
const app = createApp(); let html = "";
await new Promise(done => app.stream(() => [String(functions(lib).count() + 1), components(lib).Hello({})], { write: s => { html += s; }, end: done }));
console.log(JSON.stringify({ threw: /outside any app's render or request/.test(threw), made: seen.map(x => x === app ? "stream" : "other"), html: html.includes("8") && html.includes("7") }));
`);
  const fnsSsr = execFileSync(process.execPath, ["fns-ssr.mjs"], { cwd: tmp }).toString().trim();
  check("a host's call into .rx functions, and a CP-4d component it renders, run under the stream's app; a call outside one throws (CP-4e)", fnsSsr === '{"threw":true,"made":["stream"],"html":true}', fnsSsr);
  writeFileSync(path.join(tmp, "fns-dom.mjs"), `import lib0 from "./fns-web.mjs";
import { createRoot } from "solid-js";
import { createApp, components, functions } from "@reactivescript/runtime";
const seen = []; const lib = rt => { seen.push(rt); return lib0(rt); };
const a = createApp({ root: null }), b = createApp({ root: null });
const name = x => x === a ? "a" : x === b ? "b" : "page";
createRoot(() => { components(lib, a).Hello({}); functions(lib).count(); components(lib).Hello({}); });
createRoot(() => { components(lib, b).Hello({}); functions(lib).count(); });
functions(lib).count(); functions(lib, b).count();
console.log(JSON.stringify({ made: seen.map(name) }));
`);
  const fnsDom = execFileSync(process.execPath, ["--conditions=browser", "fns-dom.mjs"], { cwd: tmp }).toString().trim();
  check("on the client, a call and a CP-4d component run under the app of the component above, else the page's (CP-4e)", fnsDom === '{"made":["a","b","page"]}', fnsDom);
  // RG-4b: `{ children, ...rest } = props` spread into a JS component is Solid's omit view of props, so a host body that
  // reads a prop once reads it as it would read props: no derived value of the caller's, no STRICT_READ_UNTRACKED
  writeFileSync(path.join(tmp, "host.d.rx"), "export component Host(props: { label: string })\n");
  writeFileSync(path.join(tmp, "host.js"), "export const Host = props => { const label = props.label; return `host:${label}`; };\n");
  writeFileSync(path.join(tmp, "rest.rx"), [
    'import { Host } from "./host.js"',
    "export component Wrap(props: { label: string; children?: View }) {",
    "  { children, ...rest } = props",
    "  <Host {...rest} />",
    "}",
  ].join("\n"));
  const rest = JSON.parse(compile(path.join(tmp, "rest.rx"), "dom", "@solidjs/web", false, true));
  writeFileSync(path.join(tmp, "rest.mjs"), rest.modules[Object.keys(rest.modules).find(k => k.endsWith("rest.rx"))].code);
  writeFileSync(path.join(tmp, "rest-dom.mjs"), `import lib from "./rest.mjs";
import { createRoot, flush } from "solid-js";
import { createApp, components } from "@reactivescript/runtime";
const warned = []; const warn = console.warn; console.warn = (...a) => { warned.push(a.join(" ")); };
let out; createRoot(() => { out = components(lib, createApp({ root: null })).Wrap({ label: "a" }); });
flush(); console.warn = warn;
console.log(JSON.stringify({ out: typeof out === "function" ? out() : out, strict: warned.filter(w => w.includes("STRICT_READ")).length}));
`);
  const restDom = execFileSync(process.execPath, ["--conditions=browser", "--conditions=development", "rest-dom.mjs"], { cwd: tmp }).toString().trim();
  check("a props rest spread into a JS component is props' omit view: its body's one read is not a strict-read warning (RG-4b)", restDom === '{"out":"host:a","strict":0}', restDom);
  // RG-6: an instantiating fn whose result is a function (a hook answering a callback, useNavigate's) answers a constant
  // accessor: making a closure reads nothing, so a memo of it could never change, and a JS host body that reads it once
  // (as upstream's hooks are used) must not be a strict read
  writeFileSync(path.join(tmp, "nav.rx"), [
    "export fn useStep(ref by: number) {",
    "  (x: number) => x + by",
    "}",
  ].join("\n"));
  const nav = JSON.parse(compile(path.join(tmp, "nav.rx"), "dom", "@solidjs/web", false, true));
  writeFileSync(path.join(tmp, "nav.mjs"), nav.modules[Object.keys(nav.modules).find(k => k.endsWith("nav.rx"))].code);
  writeFileSync(path.join(tmp, "nav-dom.mjs"), `import lib from "./nav.mjs";
import { createComponent, createRoot, createSignal, flush } from "solid-js";
import { createApp, functions } from "@reactivescript/runtime";
const warned = []; const warn = console.warn; console.warn = (...a) => { warned.push(a.join(" ")); };
const [by, setBy] = createSignal(1);
let step; const app = createApp({ root: null });
createRoot(() => createComponent(function Host() { step = functions(lib, app).useStep(by)(); return ""; }, {}));
flush(); const one = step(10); setBy(5); flush(); const five = step(10); console.warn = warn;
console.log(JSON.stringify({ one, five, strict: warned.filter(w => w.includes("STRICT_READ")).length }));
`);
  const navDom = execFileSync(process.execPath, ["--conditions=browser", "--conditions=development", "nav-dom.mjs"], { cwd: tmp }).toString().trim();
  check("an instantiating fn's function result is a constant accessor: a host body reads it once, no strict read, and the closure stays live (RG-6)", navDom === '{"one":11,"five":15,"strict":0}', navDom);
  // SV-5a: a declared JS error class's instance is stamped with the nearest declared class up its prototype chain, whatever
  // order the program registered them in; it arrives through Solid's serializer, and a client boundary typed with the
  // class, or a base class, gives it back its own class
  writeFileSync(path.join(tmp, "classes.mjs"), `import { createApp } from "@reactivescript/runtime";
import { serialize, deserialize } from "seroval";
class Base extends Error {} class Child extends Base {} class Grand extends Child {}
const stamp = (order, err) => { const app = createApp({}); for (const [C, id, fields] of order) app.jsClass(C, id, fields); const sent = app.markSendable(err); return { sent: !!sent, cls: sent?.$class, all: sent?.$classes, isChild: sent instanceof Child, untouched: err.$class === undefined }; };
const B = [Base, "k.d.rx#Base"], C = [Child, "k.d.rx#Child"];
// what Solid would serialize: the copy, with only the declared fields, and none of what the library attached
const leaky = Object.assign(new Child("not found", { cause: new Error("db password=hunter2") }), { status: 404, response: { headers: { authorization: "Bearer x" } } });
const app = createApp({}); app.jsClass(Base, "k.d.rx#Base", ["status"]); app.jsClass(Child, "k.d.rx#Child");
const text = serialize(app.markSendable(leaky));
const back = deserialize(text);
// a declared field an instance came without: a required one is said once on the server, an optional one (\`code?\`) is not
const warned = []; const warn = console.warn; console.warn = (...a) => { warned.push(a.join(" ")); };
const fielded = createApp({}); fielded.jsClass(Base, "k.d.rx#Base", ["status", "code?"]);
const bare = fielded.markSendable(new Base("no status")); fielded.markSendable(new Base("again"));
const full = fielded.markSendable(Object.assign(new Base("both"), { status: 500, code: "E" }));
console.warn = warn;
console.log(JSON.stringify({ missing: { warned, sent: bare.$class, status: "status" in bare, code: "code" in bare, full: [full.status, full.code] }, baseFirst: stamp([B, C], new Child("c")), childFirst: stamp([C, B], new Child("c")), baseOnly: stamp([B], new Child("c")), grand: stamp([B, C], new Grand("g")), plain: stamp([B, C], new Error("p")),
  wire: { cls: back.$class, all: back.$classes, message: back.message, status: back.status, leaked: /hunter2|authorization|Bearer|stack/.test(text) } }));
`);
  const cls = JSON.parse(execFileSync(process.execPath, ["classes.mjs"], { cwd: tmp }).toString());
  const both = ["k.d.rx#Child", "k.d.rx#Base"];
  // SV-5a: a program registers every class its declarations declare, by the JS module's namespace when it does not name
  // one; a class the module does not export arrives as `undefined` and is no class, on either side
  const absent = `import { createApp } from "@reactivescript/runtime";
class Base extends Error {}
const app = createApp({ root: null });
let threw = "";
try { app.jsClass(undefined, "k.d.rx#Gone"); app.jsClass(Base, "k.d.rx#Base"); } catch (e) { threw = String(e); }
console.log(JSON.stringify({ threw, sent: typeof app.markSendable === "function" ? app.markSendable(new Base("b"))?.$class ?? null : "web" }));
`;
  writeFileSync(path.join(tmp, "absent.mjs"), absent);
  const absentServer = execFileSync(process.execPath, ["absent.mjs"], { cwd: tmp }).toString().trim();
  const absentWeb = execFileSync(process.execPath, ["--conditions=browser", "absent.mjs"], { cwd: tmp }).toString().trim();
  check("a declared class the JS module does not export is no class: registering it throws nothing, on the server or the client (SV-5a)",
    absentServer === '{"threw":"","sent":"k.d.rx#Base"}' && absentWeb === '{"threw":"","sent":"web"}', absentServer + " " + absentWeb);
  check("a subclass is sent as its own declared class, its base registered first (SV-5a)", cls.baseFirst.cls === "k.d.rx#Child" && JSON.stringify(cls.baseFirst.all) === JSON.stringify(both), JSON.stringify(cls.baseFirst));
  check("what is sent is a copy, of the instance's class; the library's instance is left as it was", cls.baseFirst.isChild && cls.baseFirst.untouched, JSON.stringify(cls.baseFirst));
  check("...and registered second", cls.childFirst.cls === "k.d.rx#Child" && JSON.stringify(cls.childFirst.all) === JSON.stringify(both), JSON.stringify(cls.childFirst));
  check("a subclass with only its base declared is stamped with the base", cls.baseOnly.sent && cls.baseOnly.cls === "k.d.rx#Base" && cls.baseOnly.all === undefined, JSON.stringify(cls.baseOnly));
  check("an undeclared subclass of a declared class is stamped with the nearest declared one", cls.grand.cls === "k.d.rx#Child", JSON.stringify(cls.grand));
  check("an undeclared class is not sent", cls.plain.sent === false && cls.plain.cls === undefined, JSON.stringify(cls.plain));
  check("the stamps survive Solid's serializer", cls.wire.cls === "k.d.rx#Child" && JSON.stringify(cls.wire.all) === JSON.stringify(both), JSON.stringify(cls.wire));
  check("only the message and the declared fields cross: no cause, headers or stack", cls.wire.message === "not found" && cls.wire.status === 404 && cls.wire.leaked === false, JSON.stringify(cls.wire));
  check("a required declared field an instance lacks is said once, naming its declaration; the failure is still sent as its class (SV-5a)", cls.missing.warned.length === 1 && /k\.d\.rx#Base declares the field status/.test(cls.missing.warned[0]) && cls.missing.sent === "k.d.rx#Base" && cls.missing.status === false, JSON.stringify(cls.missing));
  check("an optional one (`code?`) may be absent in silence, and is sent when it is there", !cls.missing.warned.some(w => /field code/.test(w)) && cls.missing.code === false && JSON.stringify(cls.missing.full) === JSON.stringify([500, "E"]), JSON.stringify(cls.missing));
  // SV-5a: a declared field the class defines as a getter (`get status() { return 404 }`) is copied as the copy's own data
  // property, the value the instance read: an assignment to the copy would hit the inherited accessor
  writeFileSync(path.join(tmp, "getter.mjs"), `import { createApp } from "@reactivescript/runtime";
import { serialize, deserialize } from "seroval";
class NotFound extends Error { get status() { return 404; } }
const app = createApp({}); app.jsClass(NotFound, "k.d.rx#NotFound", ["status"]);
let out; try { const sent = app.markSendable(new NotFound("gone")); const back = deserialize(serialize(sent)); out = { status: sent.status, own: Object.getOwnPropertyDescriptor(sent, "status")?.value, cls: sent.$class, wire: back.status }; } catch (e) { out = { threw: String(e) }; }
console.log(JSON.stringify(out));
`);
  const getter = JSON.parse(execFileSync(process.execPath, ["getter.mjs"], { cwd: tmp }).toString());
  check("a declared field that is a getter on the class is copied as its value, own data, and crosses (SV-5a)", !getter.threw && getter.status === 404 && getter.own === 404 && getter.cls === "k.d.rx#NotFound" && getter.wire === 404, JSON.stringify(getter));
  // SV-5a: a declared class's identity is the same from every entry and every checkout: a library entry in nested/
  // importing ../err.js, and the app's entry at the root, name err.d.rx alike, from the package, with no machine path
  const idOf = root => {
    rmSync(root, { recursive: true, force: true }); mkdirSync(path.join(root, "nested"), { recursive: true });
    writeFileSync(path.join(root, "package.json"), JSON.stringify({ name: "shop", type: "module" }));
    writeFileSync(path.join(root, "err.js"), "export class Gone extends Error {}\nexport const load = async () => { throw new Gone(\"x\"); };\n");
    writeFileSync(path.join(root, "err.d.rx"), "export error Gone\nexport pure fn load(): Promise<string> rejects(Gone)\n");
    const page = from => `import { Gone, load } from "${from}"\nexport component Page() {\n  x = await load() catch (e: Gone) => "gone"\n  <p>{x}</p>\n}\n`;
    writeFileSync(path.join(root, "nested/lib.rx"), page("../err.js"));
    writeFileSync(path.join(root, "main.rx"), page("./err.js").replace("export component Page", "export default component Page"));
    const ids = f => [...new Set([...Object.values(JSON.parse(compile(path.join(root, f), "ssr", "@solidjs/web", false, f.includes("nested"))).modules ?? {}).map(m => m.code).join("\n").matchAll(/"([^"]*#Gone)"/g)].map(m => m[1]))];
    return { lib: ids("nested/lib.rx"), main: ids("main.rx") };
  };
  const idA = idOf(path.join(tmp, "checkout-a")), idB = idOf(path.join(tmp, "elsewhere/checkout-b"));
  check("a declared class is named alike from a nested library entry and the root entry, and across checkouts (SV-5a)", idA.lib.length === 1 && JSON.stringify(idA.lib) === JSON.stringify(idA.main) && JSON.stringify(idA.lib) === JSON.stringify(idB.lib) && idA.lib[0] === "shop/err.d.rx#Gone" && !idA.lib[0].includes(tmp), JSON.stringify({ idA, idB }));
  writeFileSync(path.join(tmp, "client.mjs"), `import { createApp } from "@reactivescript/runtime";
import { createRoot, createMemo } from "@solidjs/signals";
class Base extends Error {} class Child extends Base {}
const sent = () => Object.assign(new Error("c"), { $class: "k.d.rx#Child", $classes: ["k.d.rx#Child", "k.d.rx#Base"] });
const caught = (declare, classes) => new Promise(done => createRoot(() => {
  const app = createApp({}); for (const [K, id] of declare) app.jsClass(K, id);
  const v = app.TypedErrored({ classes, fallback: e => e() instanceof Child ? "Child" : e() instanceof Base ? "Base" : "other", get children() { return createMemo(() => { throw sent(); }); } });
  const m = createMemo(() => { try { return v(); } catch { return "passed on"; } });
  setTimeout(() => done(m()), 0);
}));
const both = [[Base, "k.d.rx#Base"], [Child, "k.d.rx#Child"]];
const cases = { child: () => caught(both, [Child]), base: () => caught(both, [Base]), baseOnly: () => caught([[Base, "k.d.rx#Base"]], [Base]) };
console.log(await cases[process.argv[2]]());
`);
  // one process each: the client's class registry is the page's, one program's
  const cl = Object.fromEntries(["child", "base", "baseOnly"].map(c => [c, execFileSync(process.execPath, ["--conditions=browser", "client.mjs", c], { cwd: tmp }).toString().trim()]));
  check("a client boundary typed with the subclass gives the sent error its class", cl.child === "Child", JSON.stringify(cl));
  check("a client boundary typed with the base catches it, as its own class where the client declares it", cl.base === "Child", JSON.stringify(cl));
  check("a client that declares only the base gives it the base", cl.baseOnly === "Base", JSON.stringify(cl));
  // 06 ST-4d (2026-12-12): a keyed list given two rows with one key warns in a development build, never in production;
  // rows with distinct keys say nothing through insertion, reordering and deletion (a keyed equation warns when made)
  writeFileSync(path.join(tmp, "keys.mjs"), `
import { createApp } from "@reactivescript/runtime";
import { createRoot, flush, untrack } from "solid-js";
const warned = []; console.warn = (...a) => warned.push(a.join(" "));
const app = createApp({ root: null });
const [rows, w] = createRoot(() => app.source("rows", [{ id: 1, text: "a" }, { id: 2, text: "b" }], false, "id"));
const steps = [];
const step = (label, v) => { w.set(v); flush(); const list = untrack(() => rows()); steps.push([label, list.map(r => r.id).join(","), warned.length]); };
step("insert", rs => [{ id: 3, text: "c" }, ...rs]);
step("reorder", [{ id: 2, text: "b" }, { id: 3, text: "c" }, { id: 1, text: "a" }]);
step("delete", [{ id: 2, text: "b" }, { id: 1, text: "a" }]);
const before = untrack(() => rows()[0]);
let calls = 0;
w.set(rs => { calls++; rs[0].text = "B"; });
w.set(rs => { calls++; return rs.map(r => ({ ...r, text: r.text + "!" })).reverse(); });
w.set(rs => { calls++; return rs; });
flush();
const kept = untrack(() => rows()[1] === before && before.text === "B!" && rows()[0].text === "a!");
step("duplicate by a write", rs => [{ id: 1, text: "new" }, ...rs]);
step("duplicate by a value", [{ id: 5, text: "x" }, { id: 5, text: "y" }]);
const answer = createRoot(() => app.keyed("answer", "id", () => [{ id: 7 }, { id: 7 }]));
untrack(() => answer()); flush();
const out = { steps, kept, calls, warned: warned.length, first: warned[0] ?? "" };
console.log(JSON.stringify(out));
`);
  const run = dev => { try { return JSON.parse(execFileSync(process.execPath, ["--conditions=browser", ...(dev ? ["--conditions=development"] : []), "keys.mjs"], { cwd: tmp, stdio: ["ignore", "pipe", "pipe"] }).toString().trim()); } catch (e) { return { steps: [], warned: -1, first: String(e.stderr ?? e) }; } };
  const dev = run(true), prod = run(false);
  for (const result of [dev, prod]) check("keyed functional writes run once, compose and keep the same row object",
    result.kept && result.calls === 3, JSON.stringify(result));
  const quiet = dev.steps.slice(0, 3);
  check("distinct keys through insertion, reordering and deletion warn nothing",
    JSON.stringify(quiet.map(s => [s[1], s[2]])) === JSON.stringify([["3,1,2", 0], ["2,3,1", 0], ["2,1", 0]]), JSON.stringify(dev.steps));
  check("a development build warns DUPLICATE_KEY for a write, a value and a keyed equation that compute one key twice",
    dev.steps[3]?.[2] === 1 && dev.steps[4]?.[2] === 2 && dev.warned === 3 && /DUPLICATE_KEY .*rows holds two rows with id 1/.test(dev.first), JSON.stringify(dev));
  check("a production build says nothing", prod.warned === 0, JSON.stringify(prod));
} finally { rmSync(tmp, { recursive: true, force: true }); }
process.exit(fail ? 1 : 0);
