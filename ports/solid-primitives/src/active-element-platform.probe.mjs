import assert from "node:assert/strict"

function registration() {
  return {
    args() {
      const target = new EventTarget()
      let calls = 0
      this.act = dispose => {
        assert.equal(calls, 0)
        target.dispatchEvent(new Event("focus"))
        target.dispatchEvent(new Event("blur"))
        assert.equal(calls, 2)
        dispose()
        target.dispatchEvent(new Event("focus"))
        assert.equal(calls, 2)
      }
      return [target, () => { calls++ }]
    },
  }
}
export const probes = { capture: registration(), captureOwned: registration() }
