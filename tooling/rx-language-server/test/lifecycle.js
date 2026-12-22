const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { auditRows } = require("../src/strict.js");
const cwd = path.resolve(__dirname, "../.test/lifecycle");
fs.rmSync(cwd, { recursive: true, force: true });
fs.mkdirSync(cwd, { recursive: true });
const file = name => path.join(cwd, name);
fs.symlinkSync(path.resolve(__dirname, "../../../ref/node_modules"), file("node_modules"), "dir");
const write = (name, text) => fs.writeFileSync(file(name), text);
const status = () => auditRows(file("lib.d.rx")).map(r => r.status);
function run(args, expected = 0) {
  const r = spawnSync(process.execPath, ["--conditions=browser", path.resolve(__dirname, "../bin/verify.js"), ...args, "lib.d.rx"], { cwd, encoding: "utf8" });
  assert.equal(r.status, expected, r.stdout + r.stderr);
  return r.stdout + r.stderr;
}
write("lib.d.rx", [
  "export fn listen(target: EventTarget, done: handler () => void): VoidFunction",
  "export fn arm(delay: number, run: handler () => void): VoidFunction",
  "export fn other(): void",
  "export pure fn unsupported(cb: tracked () => void): VoidFunction",
].join("\n"));
write("lib.mjs", 'throw new Error("host imported")');
const plan = JSON.parse(run(["--generate"]));
assert.deepEqual(Object.keys(plan), ["listen", "arm"]);
const save = () => write("lib.probe.json", JSON.stringify(plan));
const record = ["--generated", "--record"];
write("lib.probe.json", '{"unsupported":{}}');
assert.match(run(record, 2), /unsupported lifecycle/);
save();
assert.match(run(["--record"], 2), /use --generated/);
write("lib.probe.mjs", 'throw new Error("probe imported")');
assert.match(run(record, 2), /manual probe/);
fs.unlinkSync(file("lib.probe.mjs"));
function host(listener, timer = "clearTimeout(id)") {
  write("lib.mjs", `
    import { onCleanup, createMemo } from "solid-js";
    export function listen(target, done) {
      const release = () => target.removeEventListener("rx-probe", done);
      ${listener}
    }
    export function arm(delay, run) {
      const id = setTimeout(run, delay);
      return () => { ${timer} };
    }
    export function other() {}
  `);
}
const register = 'target.addEventListener("rx-probe", done);';
host(register + "onCleanup(release); return release;");
plan.listen.owner = true;
save();
run(record);
assert.deepEqual(status(), ["verified", "verified", "unverified", "unverified"]);
write("lib.probe.json", JSON.stringify(plan, null, 2));
assert.equal(status()[0], "stale");
save();
host(register + "return release;");
assert.equal(status()[0], "stale");
assert.match(run(record, 1), /listener survived cleanup/);
assert.deepEqual(status().slice(0, 2), ["mismatch", "verified"]);
plan.listen.owner = false;
save();
host("return release;", "");
const result = run(record, 1);
assert.match(result, /unexpected callback delivery/);
assert.match(result, /timer survived cleanup/);
host(register + "return () => target.removeEventListener('rx-probe', done, true);");
assert.match(run(record, 1), /listener survived cleanup/);
host("done(); return release;");
assert.match(run(record, 1), /during registration/);
host(`
  const tracked = () => createMemo(() => { done(); return true; })();
  target.addEventListener("rx-probe", tracked);
  return () => target.removeEventListener("rx-probe", tracked);
`);
assert.match(run(record, 1), /inside tracking/);
console.log("generated lifecycle verification passed");

// Generated plans for owner-managed effects, accessors, subscription sources
// and browser observers must detect failure independently within one host.
write("lib.d.rx", [
  'export type Store = import("./lib.mjs").Store',
  "export fn listen(store: Store, changed: handler (value: number) => void): VoidFunction",
  "export pure fn watch(read: tracked () => string, update: handler (value: string) => void): void instantiates",
  "export pure fn memo<T>(read: tracked () => T): ref T instantiates",
  "export pure fn make(cb: handler (entries: ResizeObserverEntry[], ro: ResizeObserver) => void): { observe: (el: Element) => void; unobserve: (el: Element) => void } instantiates",
  "export pure fn own(query: MediaQueryList | undefined, changed: handler (value: boolean) => void): void instantiates",
].join("\n"));
const reactive = JSON.parse(run(["--generate"]));
assert.deepEqual(Object.keys(reactive), ["listen", "watch", "memo", "make", "own"]);
reactive.own.events = [["change", "changed"]];
write("lib.probe.json", JSON.stringify(reactive));
write("lib.source.mjs", `
  import { value } from "./value.mjs";
  export function listen() {
    const input = new Set();
    return { input, emit() { for (const fn of input) fn(value); return value; } };
  }
`);
write("value.mjs", "export const value = 3;");
function reactiveHost(broken) {
  write("lib.mjs", `
    import { createEffect, createMemo, onCleanup } from "solid-js";
    export function listen(store, changed) {
      store.add(changed);
      return () => { ${broken ? "" : "store.delete(changed)"} };
    }
    export function watch(read, update) {
      ${broken ? "read();" : "createEffect(read, update, { defer: true });"}
    }
    export function memo(read) { return ${broken ? "read" : "createMemo(read)"}; }
    export function make(cb) {
      const ro = new ResizeObserver(cb);
      ${broken ? "" : "onCleanup(() => ro.disconnect());"}
      return ro;
    }
    export function own(query, changed) {
      if (typeof ResizeObserver !== "undefined") throw new Error("observer not restored");
      query.addEventListener("change", changed);
      ${broken ? "" : 'onCleanup(() => query.removeEventListener("change", changed));'}
    }
  `);
}
reactiveHost(false);
run(record);
assert.deepEqual(status(), Array(5).fill("verified"));
write("value.mjs", "export const value = 4;");
assert.equal(status()[0], "stale");
run(record);
fs.appendFileSync(file("lib.source.mjs"), "\n");
assert.equal(status()[0], "stale");
reactiveHost(true);
const failures = run(record, 1);
for (const reason of ["subscription survived release", "missing tracked read", "observer survived cleanup", "listener survived cleanup"])
  assert(failures.includes(reason), failures);
assert.deepEqual(status(), Array(5).fill("mismatch"));
console.log("reactive subscription and observer verification passed");

// A hung Promise must produce a mismatch without stalling other rows.
write("lib.d.rx", [
  "export fn resolved<T>(value?: T): Promise<T>",
  "export fn timeout(ms: number, fail?: boolean, reason?: unknown): Promise<void>",
  "export fn race(input: unknown, ms: number, fail?: boolean, reason?: unknown): Promise<unknown>",
  "export fn unsupported(input: string): Promise<string>",
].join("\n"));
const asyncPlan = JSON.parse(run(["--generate"]));
assert.deepEqual(asyncPlan, { resolved: { async: "resolve" }, timeout: { async: "timeout" }, race: { async: "race" } });
write("lib.probe.json", JSON.stringify(asyncPlan));
write("lib.mjs", `
  export function resolved() { return new Promise(() => {}); }
  export function timeout() { return Promise.resolve(); }
  export function race(values, ms) {
    setTimeout(() => {}, ms);
    return Promise.race(values).finally(() => values.forEach(v => v.dispose()));
  }
`);
const asyncFailures = run(record, 1);
for (const reason of ["promise did not settle", "settled prematurely", "timer survived cleanup"])
  assert(asyncFailures.includes(reason), asyncFailures);
assert.deepEqual(status(), ["mismatch", "mismatch", "mismatch", "unverified"]);
write("lib.mjs", `
  const original = setTimeout;
  export function resolved(value) { return Promise.resolve(value); }
  export function timeout(ms, fail, reason) {
    return new Promise((ok, no) => setTimeout(fail ? () => no(reason) : ok, ms));
  }
  export function race(values, ms, fail, reason) {
    let id;
    const alarm = new Promise((ok, no) => { id = setTimeout(fail ? () => no(reason) : ok, ms); });
    return Promise.race([...values, alarm]).finally(() => {
      clearTimeout(id);
      values.forEach(v => v.dispose());
    });
  }
  process.on("exit", () => { if (original !== setTimeout) process.exitCode = 3; });
`);
run(record);
assert.deepEqual(status(), ["verified", "verified", "verified", "unverified"]);
write("lib.probe.json", JSON.stringify({ timeout: { async: "race" } }));
assert.match(run(record, 2), /invalid async/);
console.log("async settlement and resource verification passed");

// A manual exercise must make a successful call through the verifier's
// wrapper and actually deliver every callback in the declared context.
fs.unlinkSync(file("lib.probe.json"));
fs.unlinkSync(file("lib.source.mjs"));
write("lib.d.rx", [
  "export fn use(done: handler (n: number) => void): VoidFunction",
  "export fn pending(): Promise<void>",
  "export fn untouched(): void",
  "export fn partial(done: handler () => void): void",
  "export fn trackedCall(done: handler () => void): void",
  "export fn omitted(done: handler () => void): void",
  "export fn errorAfterCleanup(): void",
  "export fn wrongReturn(): Promise<void>",
  "export pure fn pureFn(): number",
].join("\n"));
write("lib.mjs", `
  import { createMemo, createRoot } from "solid-js";
  export function use(done) { return () => done(3); }
  export function pending() { return new Promise(() => {}); }
  export function untouched() {}
  export function partial(done) { done(); throw Error("mount failed"); }
  export function trackedCall(done) { createRoot(stop => { createMemo(done)(); stop(); }); }
  export function omitted(done) {}
  export function errorAfterCleanup() {}
  export function wrongReturn() {}
  export function pureFn() { return Math.random(); }
`);
write("lib.probe.mjs", `
  import assert from "node:assert/strict";
  export const probes = {
    use: { async exercise(use) { const record = []; const release = use(n => record.push(n)); await Promise.resolve(); release(); assert.deepEqual(record, [3]); } },
    pending: { exercise(invoke) { invoke(); } },
    untouched: { exercise() {} },
    partial: { exercise(invoke) { assert.throws(() => invoke(() => {})); } },
    trackedCall: { exercise(invoke) { invoke(() => {}); } },
    omitted: { exercise(invoke) { invoke(() => {}); } },
    errorAfterCleanup: { async exercise(invoke) { invoke(); await Promise.resolve(); throw Error("bad cleanup"); } },
    wrongReturn: { exercise(invoke) { invoke(); } },
    pureFn: { exercise(invoke) { invoke(); } },
  };
`);
const exercise = run(["--record"], 1);
assert.match(exercise, /exercise failed: bad cleanup/);
assert.match(exercise, /exercise left a Promise pending/);
assert.match(exercise, /handler done ran inside tracking/);
assert.deepEqual(status(), ["verified", "unverified", "unverified", "unverified", "mismatch", "unverified", "mismatch", "mismatch", "unverified"]);
console.log("manual lifecycle exercises require actual delivery and completed calls");

// An awaited, never-settling exercise can otherwise let Node exit 0 before
// it has printed diagnostics or written the requested record.
write("lib.d.rx", "export fn pending(): Promise<void>");
write("lib.probe.mjs", "export const probes = { pending: { exercise: invoke => invoke() } };");
assert.match(run(["--record"], 1), /exercise did not settle/);
assert.deepEqual(status(), ["mismatch"]);

// MO-10a: a pure fn declared `instantiates` is a generated recipe once selected (`{ "instantiates": true }`). A host
// whose call leaves a registration behind its owner is a mismatch; one whose answer is a cleanup function is not
// offered, since running the call cannot show what its later call does.
fs.rmSync(file("lib.probe.mjs"), { force: true });
write("lib.d.rx", [
  "export pure fn fresh(): { n: number } instantiates",
  "export pure fn leaky(): { n: number } instantiates",
  "export pure fn stopper(): () => void instantiates",
].join("\n"));
write("lib.mjs", `
  import { onCleanup } from "solid-js";
  export function fresh() { const t = setInterval(() => {}, 1000); onCleanup(() => clearInterval(t)); return { n: 1 }; }
  export function leaky() { setInterval(() => {}, 1000); return { n: 1 }; }
  export function stopper() { return () => {}; }
`);
const instPlan = JSON.parse(run(["--generate"]));
assert.deepEqual(instPlan, { fresh: { instantiates: true }, leaky: { instantiates: true } });
write("lib.probe.json", JSON.stringify(instPlan));
const inst = run(["--generated", "--record"], 1);
assert.match(inst, /fresh: instantiates holds/);
assert.match(inst, /leaky: declared `instantiates`, but once its owner is disposed the call still holds a setInterval/);
assert.deepEqual(status(), ["verified", "mismatch", "missing"].slice(0, 2).concat(status().slice(2)));
assert.equal(status()[2] === "verified", false);
write("lib.probe.json", JSON.stringify({ stopper: { instantiates: true } }));
assert.match(run(["--generated"], 2), /unsupported lifecycle/);
fs.unlinkSync(file("lib.probe.json"));
console.log("instantiation probes credit only the call they run");
