import { getEventListeners } from "node:events"
import assert from "node:assert/strict"

export function untilStopped() {
  const input = new EventTarget()
  let cancelled = false
  input.cancel = () => {
    cancelled = true
    input.dispatchEvent(new Event("cancel"))
  }
  function detached() {
    for (const event of ["finish", "cancel"]) {
      assert.equal(getEventListeners(input, event).length, 0, event + " listener retained")
    }
  }
  return {
    input,
    emit() {
      input.dispatchEvent(new Event("finish"))
      detached()
    },
    released(early) { assert.equal(cancelled, early); detached() },
  }
}
