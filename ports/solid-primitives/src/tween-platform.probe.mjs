import assert from "node:assert/strict"

export const probes = {
  output: {
    args: () => [() => 7],
    act: read => assert.equal(read(), 7),
  },
  frames: {
    args() {
      const jobs = new Map()
      let id = 0, calls = 0
      const originals = ["requestAnimationFrame", "cancelAnimationFrame"].map(name =>
        [name, Object.getOwnPropertyDescriptor(globalThis, name)])
      globalThis.requestAnimationFrame = fn => { jobs.set(++id, fn); return id }
      globalThis.cancelAnimationFrame = key => jobs.delete(key)
      this.act = cancel => {
        try {
          assert.equal(jobs.size, 1)
          const tick = jobs.get(1)
          jobs.delete(1)
          tick(performance.now())
          assert.equal(calls, 1)
          assert.equal(jobs.size, 1)
          const stale = jobs.get(2)
          cancel()
          stale(performance.now())
          assert.equal(calls, 1)
          assert.equal(jobs.size, 0)
        } finally {
          for (const [name, descriptor] of originals) {
            if (descriptor) Object.defineProperty(globalThis, name, descriptor)
            else delete globalThis[name]
          }
        }
      }
      return [(elapsed, resume) => {
        assert.ok(elapsed >= 0)
        calls++
        resume()
      }]
    },
  },
}
