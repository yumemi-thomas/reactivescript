// Promise probes advance only controlled inputs. A turn boundary drains the
// microtask queue without ever awaiting a potentially stuck host promise.
const assert = require("node:assert/strict");
const turn = () => new Promise(resolve => setImmediate(resolve));

function plan({ params, ret, cbs }) {
  if (cbs.some(c => !c.handler || c.field || c.ref)) return;
  const types = params.map(p => p.slice(p.indexOf(":") + 1).trim());
  const signature = types.join(";");
  let kind;
  if (ret === "Promise<void>" && signature === "number;boolean;unknown") kind = "timeout";
  if (ret === "Promise<unknown>" && signature === "unknown;number;boolean;unknown") kind = "race";
  if (ret === "Promise<T>" && signature === "T") kind = "resolve";
  if (ret === "Promise<void>" && signature === "HTMLMediaElement") kind = "playback";
  if (ret === "Promise<T>" && /^import\("[^"]+"\)\.Listen<T>$/.test(signature)) kind = "first-event";
  if (signature === "handler () => T | Promise<T>" &&
      /^\{ promise: Promise<T>; start: \(\w+: VoidFunction\) => void; cancel: \(\w+: string\) => void \}$/.test(ret)) kind = "job";
  if (ret === "Promise<unknown[]>" && types.length === 2 && types[0].endsWith("[]") &&
      /^handler \(.+, \w+: number\) => Promise<unknown>$/.test(types[1])) kind = "ordered-batch";
  if (ret === "Promise<unknown>" && types.length === 6 && types[0].endsWith(".SendFunction") &&
      types[2] === "AbortSignal" && types.slice(3).every(t => /^handler \(.+\) => void$/.test(t))) kind = "request";
  if (types[0] === '"one"' && types.length === 2 && types[1].endsWith(".Select") &&
      /^<T>\(\w+: import\(".+"\)\.Read<T>\) => import\(".+"\)\.Until<T>$/.test(ret)) kind = "disposable-wait";
  if (kind) return { kind, async: true, recipe: { async: kind } };
}

function deferred() {
  let resolve, reject;
  const promise = new Promise((ok, fail) => { resolve = ok; reject = fail; });
  // A broken host may ignore its input. Keep that rejection local so the
  // verifier reports the missing settlement and still checks the next row.
  promise.catch(() => {});
  return { promise, resolve, reject };
}

function observe(promise) {
  assert(promise instanceof Promise, "expected a Promise");
  const results = [];
  promise.then(value => results.push(["resolve", value]), error => results.push(["reject", error]));
  return async (state, value) => {
    await turn();
    if (!state) return assert.equal(results.length, 0, "settled prematurely");
    assert.equal(results.length, 1, "promise did not settle");
    assert.equal(results[0][0], state, "wrong settlement");
    if (value instanceof RegExp) assert.match(results[0][1]?.message ?? "", value);
    else if (Array.isArray(value)) assert.deepEqual(results[0][1], value);
    else assert.equal(results[0][1], value, "wrong settlement value");
  };
}

async function timers(fn, race, clock) {
  for (const winner of race ? ["input", "alarm"] : ["alarm"]) for (const fail of [false, true]) {
    const driver = clock({ timer: "timeout" });
    try {
      const input = deferred(), other = deferred(), disposed = [];
      const values = [input, other].map((d, i) => Object.assign(d.promise, { dispose: () => disposed.push(i) }));
      const reason = new Error("alarm"), value = new Error("input");
      const check = observe(fn(...(race ? [values] : []), 10, fail, reason));
      await check();
      assert.deepEqual(disposed, []);
      if (winner === "input") fail ? input.reject(value) : input.resolve(value);
      else driver.send();
      const expected = winner === "input" ? value : fail ? reason : undefined;
      await check(fail ? "reject" : "resolve", expected);
      driver.empty();
      if (race) {
        other.resolve("late");
        await turn();
        assert.deepEqual(disposed.sort(), [0, 1], "race must dispose every input exactly once");
      }
    } finally { driver.restore(); }
  }
}

async function job(s, fn) {
  for (const mode of ["cancel", "resolve", "reject", "throw"]) {
    const task = deferred(), value = new Error("task");
    let calls = 0, done = 0;
    const api = fn(() => {
      assert(!s.getObserver());
      calls++;
      if (mode === "throw") throw value;
      return task.promise;
    });
    const check = observe(api.promise);
    await check();
    assert.equal(calls, 0);
    if (mode === "cancel") {
      api.cancel("cancelled");
      await check("reject", /^cancelled$/);
      assert.equal(calls, 0);
      continue;
    }
    api.start(() => done++);
    if (mode !== "throw") {
      await check();
      assert.equal(done, 0);
      if (mode === "reject") task.reject(value);
      else task.resolve(value);
    }
    await check(mode === "resolve" ? "resolve" : "reject", value);
    assert.equal(calls, 1);
    assert.equal(done, 1, "job must release its slot exactly once");
  }
}

async function batch(s, fn) {
  const files = [{}, {}, {}], tasks = files.map(deferred), calls = [];
  const check = observe(fn(files, (file, index) => {
    assert(!s.getObserver());
    assert.equal(file, files[index]);
    calls.push(index);
    return tasks[index].promise;
  }));
  assert.deepEqual(calls, [0, 1, 2]);
  tasks[2].resolve("last");
  tasks[1].reject(new Error("middle"));
  await check();
  tasks[0].resolve("first");
  await check("resolve", ["first", undefined, "last"]);
}

async function request(s, fn) {
  for (const mode of ["resolve", "reject", "abort"]) {
    const task = deferred(), controller = new AbortController(), file = { name: "probe" };
    const value = mode === "abort" ? new DOMException("Cancelled", "AbortError") : new Error(mode);
    const update = { loaded: 1, total: 2, percentage: 50 };
    const calls = [];
    const spy = name => data => {
      assert(!s.getObserver());
      calls.push([name, data]);
    };
    const check = observe(fn((input, progress, signal) => {
      assert.equal(input, file);
      assert.equal(signal, controller.signal);
      signal.addEventListener("abort", () => task.reject(signal.reason), { once: true });
      progress(update);
      return task.promise;
    }, file, controller.signal, spy("progress"), spy("success"), spy("failure")));
    await check();
    assert.deepEqual(calls, [["progress", update]]);
    if (mode === "abort") controller.abort(value);
    else task[mode](value);
    await check("resolve", mode === "resolve" ? value : undefined);
    assert.deepEqual(calls, [["progress", update], [mode === "resolve" ? "success" : "failure", value]]);
  }
}

async function wait(s, fn) {
  for (const mode of ["resolve", "dispose", "owner"]) {
    const [read, set] = s.createSignal(false);
    let reads = 0, dispose;
    try {
      const pending = s.createRoot(stop => {
        dispose = stop;
        return fn("one", values => values[0] || undefined)(() => { reads++; return read(); });
      });
      const check = observe(pending);
      assert.equal(typeof pending.dispose, "function");
      s.flush();
      await check();
      assert(reads > 0, "missing initial read");
      if (mode === "resolve") set(true);
      else if (mode === "dispose") pending.dispose();
      else { dispose(); dispose = undefined; }
      s.flush();
      if (mode === "resolve") await check("resolve", true);
      else await check("reject", undefined);
      const before = reads;
      set(mode !== "resolve");
      s.flush();
      await turn();
      assert.equal(reads, before, "read survived settlement");
    } finally { dispose?.(); }
  }
}

async function exercise(s, fn, kind, clock) {
  assert.equal(typeof fn, "function");
  switch (kind) {
    case "timeout": case "race": return timers(fn, kind === "race", clock);
    case "disposable-wait": return wait(s, fn);
    case "job": return job(s, fn);
    case "ordered-batch": return batch(s, fn);
    case "request": return request(s, fn);
    case "first-event": {
      const listeners = new Set(), value = {};
      const check = observe(fn(listener => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      }));
      await check();
      assert.equal(listeners.size, 1);
      for (const listener of [...listeners]) listener(value);
      await check("resolve", value);
      assert.equal(listeners.size, 0, "listener survived settlement");
      return;
    }
    case "resolve": case "playback": {
      for (const state of ["resolve", "reject"]) {
        const gate = deferred();
        let calls = 0;
        const check = observe(fn(kind === "resolve" ? gate.promise : { play() { calls++; return gate.promise; } }));
        await check();
        const value = state === "reject" ? new Error("rejected") : kind === "resolve" ? {} : undefined;
        gate[state](value);
        await check(state, value);
        if (kind === "playback") assert.equal(calls, 1);
      }
      if (kind === "resolve") {
        const value = {};
        await observe(fn(value))("resolve", value);
      }
      return;
    }
    default: throw new Error("unsupported async recipe");
  }
}

module.exports = { plan, exercise };
