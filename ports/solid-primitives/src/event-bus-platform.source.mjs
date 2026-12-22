// A controllable Listen<T> source. Count retained listeners independently of delivery.
import assert from "node:assert/strict"
export function single() {
  const listeners = new Set()
  let version = 0
  return {
    input(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    emit() {
      version++
      for (const listener of [...listeners]) listener(version)
      assert.equal(listeners.size, 0, "one-shot listener retained")
      return version
    },
  }
}
