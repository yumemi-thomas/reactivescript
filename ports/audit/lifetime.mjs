import assert from "node:assert/strict"
import { captureOwned } from "../solid-primitives/src/active-element-platform.js"
import { openConfirm } from "../ui-sdk/src/overlay-host.js"
import { startOptions, watchOptions, observePreference } from "../ui-sdk/src/hooks-host.js"
import { createRoot } from "solid-js"

// Releasing the owner must detach both listeners without an explicit stop.
const target = new EventTarget()
let calls = 0
const release = createRoot(dispose => {
  captureOwned(target, () => { calls++ })
  return dispose
})
target.dispatchEvent(new Event("focus"))
assert.equal(calls, 1)
release()
target.dispatchEvent(new Event("blur"))
target.dispatchEvent(new Event("focus"))
assert.equal(calls, 1)

// Both adapters must observe a changed initial snapshot and release their subscription. `changed` is a handler
// (06 AC-1h, 09 MO-10g): the initial report comes after the call that hands it over, never during it, and not at
// all once the subscription is stopped.
for (const start of [
  (source, notify) => watchOptions({ helper: source, initial: {} }, notify),
  observePreference,
]) {
  for (const early of [false, true]) {
    const listeners = new Set()
    let updates = 0
    const stop = start({
      getState: () => ({}),
      subscribe(fn) {
        listeners.add(fn)
        return () => listeners.delete(fn)
      },
    }, () => { updates++ })
    assert.equal(updates, 0)
    if (early) {
      stop()
      await Promise.resolve()
      assert.equal(updates, 0)
      assert.equal(listeners.size, 0)
      continue
    }
    await Promise.resolve()
    assert.equal(updates, 1)
    for (const fn of listeners) fn()
    assert.equal(updates, 2)
    stop()
    assert.equal(listeners.size, 0)
  }
}

// A confirmation disposed before its microtask must settle exactly once.
for (const early of [true, false]) {
  const events = []
  const stop = openConfirm({ open: () => events.push("open"), done: () => events.push("done") })
  if (early) stop()
  await Promise.resolve()
  stop()
  assert.deepEqual(events, [early ? "done" : "open"])
}
console.log("✓ owner disposal, snapshot delivery and cancellation")

// Exercise the actual Core loader through the Solid host. A superseded
// request can resolve or reject even when the transport ignores its signal.
for (const stale of ["resolve", "reject"]) {
  const pending = []
  const { dispose, helper } = createRoot(dispose => {
    const { helper } = startOptions((query, { signal }) => new Promise((resolve, reject) => {
      pending.push({ resolve, reject, signal })
    }), { immediate: true })
    return { dispose, helper }
  })
  assert.equal(pending.length, 1)
  helper.reload()
  assert(pending[0].signal.aborted)
  pending[1].resolve(["current"])
  await Promise.resolve()
  const current = helper.getState()
  assert.deepEqual(current.items, ["current"])
  pending[0][stale](stale === "resolve" ? ["late"] : new Error("late"))
  await Promise.resolve()
  assert.equal(helper.getState(), current)
  helper.reload()
  const error = new Error("current")
  pending[2].reject(error)
  await Promise.resolve()
  assert.equal(helper.getState().error, error)
  helper.reload()
  dispose()
  const last = helper.getState()
  assert.equal(last.status, "idle")
  assert(pending[3].signal.aborted)
  pending[3][stale](stale === "resolve" ? ["disposed"] : new Error("disposed"))
  await Promise.resolve()
  assert.equal(helper.getState(), last)
}
console.log("✓ UI SDK async options reject stale completions after reload and disposal")
