import assert from "node:assert/strict"

export const probes = {
  completion: {
    args() {
      let generation = 1
      const events = []
      this.act = ({ bindDone, done }) => {
        const stale = bindDone()
        generation++
        stale(new Event("stale"))
        assert.deepEqual(events, [])
        bindDone()(new Event("current"))
        done(new Event("direct"))
        assert.deepEqual(events, ["current", "direct"])
      }
      return [() => generation, event => events.push(event.type)]
    },
  },
  frame: {
    exercise(frame) {
      const jobs = new Map()
      let id = 0, calls = 0
      const overrides = {
        document: { body: { offsetHeight: 12 } },
        requestAnimationFrame(fn) { jobs.set(++id, fn); return id },
        cancelAnimationFrame(key) { jobs.delete(key) },
      }
      const saved = Object.getOwnPropertyDescriptors(globalThis)
      try {
        for (const [name, value] of Object.entries(overrides))
          Object.defineProperty(globalThis, name, { configurable: true, value })
        const cancel = frame(() => assert.fail("cancelled frame ran"))
        const release = frame(() => calls++)
        assert.equal(calls, 0)
        cancel()
        cancel()
        assert.deepEqual([...jobs.keys()], [2])
        const tick = jobs.get(2)
        jobs.delete(2)
        tick(16)
        assert.equal(calls, 1)
        release()
        assert.equal(jobs.size, 0)
      } finally {
        for (const name of Object.keys(overrides)) {
          if (saved[name]) Object.defineProperty(globalThis, name, saved[name])
          else delete globalThis[name]
        }
      }
    },
  },
  settle: {
    args() {
      const first = Promise.withResolvers(), replacement = Promise.withResolvers()
      let active = first, calls = 0
      const element = {
        isConnected: true,
        getAnimations({ subtree }) {
          assert.equal(subtree, true)
          return active ? [{ finished: active.promise }] : []
        },
      }
      this.act = async cancel => {
        assert.equal(calls, 0)
        active = replacement
        first.reject(new Error("animation replaced"))
        await new Promise(resolve => setImmediate(resolve))
        assert.equal(calls, 0)
        active = null
        replacement.resolve()
        await new Promise(resolve => setImmediate(resolve))
        assert.equal(calls, 1)
        cancel()
      }
      return [element, 0, 5000, animation => !!animation.finished, () => calls++]
    },
  },
}
