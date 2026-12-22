import assert from "node:assert/strict"
import { createSignal, flush } from "solid-js"

export const probes = {
  watchDevices: {
    async exercise(watch) {
      const pending = [], lists = []
      let refresh
      const mediaDevices = {
        enumerateDevices: () => new Promise((resolve, reject) => pending.push({ resolve, reject })),
        addEventListener(name, fn) { assert.equal(name, "devicechange"); refresh = fn },
        removeEventListener(name, fn) {
          assert.equal(name, "devicechange")
          assert.equal(fn, refresh)
          refresh = undefined
        },
      }
      const saved = Object.getOwnPropertyDescriptor(globalThis, "navigator")
      try {
        Object.defineProperty(globalThis, "navigator", { value: { mediaDevices }, configurable: true })
        const stop = watch(list => lists.push(list))
        refresh()
        refresh()
        const current = [{ deviceId: "current" }]
        pending[2].resolve(current)
        pending[1].reject(new Error("superseded"))
        pending[0].resolve([{ deviceId: "stale" }])
        await Promise.resolve()
        assert.deepEqual(lists, [current])
        refresh()
        pending[3].reject(new Error("permission lost"))
        await Promise.resolve()
        assert.deepEqual(lists, [current, []])
        const stale = refresh
        refresh()
        stop()
        stop()
        assert.equal(refresh, undefined)
        stale()
        assert.equal(pending.length, 5)
        pending[4].resolve(current)
        await Promise.resolve()
        assert.deepEqual(lists, [current, []])
      } finally {
        if (saved) Object.defineProperty(globalThis, "navigator", saved)
        else delete globalThis.navigator
      }
    },
  },
  selected: {
    args() {
      const initial = [{ deviceId: "first" }]
      const [read, set] = createSignal(initial)
      this.act = selected => {
        assert.equal(selected(), initial)
        set([...initial])
        flush()
        assert.equal(selected(), initial)
        const next = [{ deviceId: "second" }]
        set(next)
        flush()
        assert.equal(selected(), next)
      }
      return [read, (before, after) => before[0] === after[0]]
    },
  },
}
