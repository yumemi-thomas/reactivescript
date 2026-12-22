import assert from "node:assert/strict"

export const probes = {
  provider: {
    args: () => [(plugins, options) => {
      assert.deepEqual(plugins, ["probe"])
      assert.equal(options.enabled, true)
      return () => ({ ready: true })
    }],
    run(api) {
      let observed
      const render = api.Provider({
        plugins: ["probe"], options: { enabled: true },
        get children() { observed = api.read().ready; return null },
      })
      if (typeof render === "function") render()
      assert.equal(observed, true)
    },
  },
  initialize: { args: () => [[{ name: "probe" }], () => {}] },
  collect: { args: () => [2, () => 1], run: list => assert.deepEqual(list, [1, 1]) },
  flag: { run(f) { assert.equal(f.raised(), false); f.raise(); assert.equal(f.raised(), true) } },
  interval: { args: () => [() => {}, 10], act: stop => stop() },
}
