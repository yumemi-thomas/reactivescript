// A host-specific exercise controls setup, stimulus and disposal. Only the
// verifier gets to say which compiler obligations those observations cover.
async function verifyExercise(s, row, fn, host, probe) {
  const { name, line, cbs } = fn;
  const ob = ["exists", ...cbs.map(c => "callbacks:" + c.name)];
  const result = (status, message) => ({ line, ob, status, what: name + ": " + message });
  if (!row || row.overlay || row.obligations?.length !== ob.length || !ob.every(o => row.obligations.includes(o)) ||
      cbs.some(c => c.ref || c.field || !(c.tracked || c.handler)) || (cbs.length && typeof s.getObserver !== "function"))
    return result("unverified", "exercise needs a plain function with direct handler or tracked callbacks");
  const runs = [];
  let misplaced;
  function invoke(...args) {
    const run = { seen: new Set(), status: "threw" };
    runs.push(run);
    for (const c of cbs) {
      const callback = args[c.index];
      if (typeof callback !== "function") continue;
      args[c.index] = function (...values) {
        const tracking = !!s.getObserver();
        if (c.handler && tracking) misplaced = c.name;
        const value = Reflect.apply(callback, this, values);
        if (!c.tracked || tracking) run.seen.add(c.name);
        return value;
      };
    }
    const value = host(...args);
    if (value instanceof Promise) {
      run.status = "pending";
      value.then(() => { run.status = "ok"; }, () => { run.status = "rejected"; });
    } else if (row.promiseResult || /^Promise(?:Like)?\s*</.test(fn.ret)) {
      run.status = "wrong type";
    } else run.status = "ok";
    return value;
  }
  // A pending Promise alone does not keep Node alive. If an exercise
  // awaits a host that never settles, finish the record instead of exiting
  // successfully without any verdict. Real timers and I/O can still run.
  let idle;
  try {
    const stalled = new Promise((_, reject) => {
      idle = () => reject(new Error("exercise did not settle before the event loop became idle"));
      process.once("beforeExit", idle);
    });
    await Promise.race([probe.exercise(invoke), stalled]);
    if (misplaced) return result("fail", "handler " + misplaced + " ran inside tracking");
    if (runs.some(r => r.status === "wrong type")) return result("fail", "expected a Promise");
    if (runs.some(r => r.status === "pending")) return result("unverified", "exercise left a Promise pending");
    const complete = runs.filter(r => r.status === "ok");
    if (!complete.length) return result("unverified", "exercise needs a successful host call");
    const missing = cbs.filter(c => !complete.some(r => r.seen.has(c.name)));
    if (missing.length) return result("unverified", "exercise did not establish callback placement for " + missing.map(c => c.name).join(", "));
    return result("ok", "exercise passed (" + complete.length + " successful calls)");
  } catch (error) {
    return result("fail", "exercise failed: " + (error?.message ?? String(error)));
  } finally {
    process.removeListener("beforeExit", idle);
  }
}

module.exports = { verifyExercise };
