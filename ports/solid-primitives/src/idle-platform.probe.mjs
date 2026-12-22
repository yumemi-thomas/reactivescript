import assert from "node:assert/strict"

export const probes = {
  connect: {
    args() {
      const phases = []
      const element = new EventTarget()
      const rules = {
        transition: (_, command) => command === "stop" ? "stopped" : "active",
        allow: () => true,
        notice: () => undefined,
      }
      this.act = timer => {
        timer.start()
        element.dispatchEvent(new Event("keydown"))
        timer.stop()
        element.dispatchEvent(new Event("keydown"))
        assert.deepEqual(phases, ["active", "active", "stopped"])
      }
      return [{ element, startManually: true }, ["keydown"], 60_000, 0, rules, phase => phases.push(phase)]
    },
  },
}
