// Test only controlled devices. Never contact browser permission APIs.
import assert from "node:assert/strict"

async function withGlobals(overrides, run) {
  const saved = new Map()
  try {
    for (const [key, value] of Object.entries(overrides)) {
      saved.set(key, Object.getOwnPropertyDescriptor(globalThis, key))
      Object.defineProperty(globalThis, key, { configurable: true, value })
    }
    await run()
  } finally {
    for (const [key, descriptor] of saved) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor)
      else delete globalThis[key]
    }
  }
}

function media() {
  const tracks = [0, 1].map(() => ({ enabled: true, stops: 0, stop() { this.stops++ } }))
  return { getTracks: () => tracks, stopped: () => tracks.map(t => t.stops) }
}

export const probes = {
  acquire: {
    async exercise(acquire) {
      for (const display of [true, false]) for (const early of [true, false]) {
        const stream = media(), delivered = [], options = { video: true }
        let resolve
        const method = display ? "getDisplayMedia" : "getUserMedia"
        const mediaDevices = { [method](arg) {
          assert.equal(arg, options)
          return new Promise(done => { resolve = done })
        } }
        await withGlobals({ navigator: { mediaDevices } }, async () => {
          const stop = acquire(options, display, value => delivered.push(value))
          if (early) stop()
          resolve(stream)
          await new Promise(done => setImmediate(done))
          assert.deepEqual(delivered, early ? [] : [stream])
          if (!early) assert.deepEqual(stream.stopped(), [0, 0])
          stop()
          stop()
          assert.deepEqual(stream.stopped(), [1, 1])
        })
      }
    },
  },
  muteTracks: {
    exercise(mute) {
      const stream = media()
      for (const on of [true, false]) {
        mute(stream, on)
        assert(stream.getTracks().every(t => t.enabled === !on))
      }
      assert.deepEqual(stream.stopped(), [0, 0])
    },
  },
  requestPermission: {
    async exercise(request) {
      const stream = media(), options = { audio: true }
      const mediaDevices = { async getUserMedia(arg) { assert.equal(arg, options); return stream } }
      await withGlobals({ navigator: { mediaDevices } }, async () => {
        await request(options)
        assert.deepEqual(stream.stopped(), [1, 1])
        mediaDevices.getUserMedia = async () => { throw new Error("denied") }
        await assert.rejects(request(options), /denied/)
      })
    },
  },
  meter: {
    async exercise(meter) {
      const samples = [], frames = new Map()
      let closes = 0, disconnects = 0, next = 0
      class AudioContext {
        createAnalyser() { return { frequencyBinCount: 2, getByteFrequencyData: data => data.fill(10) } }
        createMediaStreamSource() { return { connect() {}, disconnect() { disconnects++ } } }
        resume() {}
        close() { closes++ }
      }
      await withGlobals({
        AudioContext,
        requestAnimationFrame: fn => { frames.set(++next, fn); return next },
        cancelAnimationFrame: id => frames.delete(id),
      }, () => {
        const control = meter(value => samples.push(value))
        assert.equal(control.initial, 40)
        assert.deepEqual(samples, [])
        const disconnect = control.attach(media())
        const [[id, tick]] = frames
        frames.delete(id)
        tick()
        assert.deepEqual(samples, [40])
        const [late] = frames.values()
        control.stop()
        late()
        disconnect()
        control.stop()
        assert.deepEqual(samples, [40])
        assert.equal(frames.size, 0)
        assert.equal(closes, 1)
        assert.equal(disconnects, 1)
      })
    },
  },
}
