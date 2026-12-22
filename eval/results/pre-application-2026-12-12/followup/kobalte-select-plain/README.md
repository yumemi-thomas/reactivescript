# B5: Kobalte's Select in plain Solid

The benchmark's `kobalte-select` app, written as plain Solid 2 JSX (no ReactiveScript), on the bench workspace's
pins (solid-js 2.0.2, @solidjs/web 2.0.2, @kobalte/core 2.0.0-alpha.4, @solidjs/vite-plugin 3.0.1), driven with
the same interactions: open, pick Apple, add Cherry, open again, pick Cherry.

Run from this directory, with the bench workspace installed (`node bench/run.mjs` once):

    ln -s ../../../../../bench/.out/ws/node_modules node_modules
    node drive.mjs

Observed 2026-12-12: selection and list updates work. After the list grows, Solid's development build warns
`STRICT_READ_UNTRACKED`, as it does in the RX app. Before the list grows, plain Solid also warns
`EFFECT_WRITES_OWN_SOURCE` and `EFFECT_RELAY_TEAR`, which the RX app does not produce. The warning
originates in Kobalte's selection effect, not in the RX compiler. RX keeps it visible (the task's `known` entry).

## Cause and proposed upstream change (2026-12-13)

`SelectBase` (`@kobalte/core/dist/select`) trims the selection when the options change:

```js
createEffect(() => flattenOptionKeys(), (keys) => {
  const selectionManager = untrack(() => listState.selectionManager());
  const keysToKeep = [...untrack(() => selectionManager.selectedKeys())].filter((key) => keys.includes(key));
  selectionManager.setSelectedKeys(keysToKeep);   // reads selectionMode() and the collection (getKey) in the callback
}, { defer: true });
```

`SelectionManager.setSelectedKeys` reads `selectionMode()` and calls `getKey`, which reads the collection, inside
the effect's callback. Solid 2 reports that read as `STRICT_READ_UNTRACKED`. The proposed change wraps the call in
`untrack(…)`, as the two reads before it already are. `vite.config.mjs` applies it to the installed copy as Vite
serves it, with nothing on disk changed:

    KOBALTE_UNBUNDLED=1 node drive.mjs   # served from source, unpatched: STRICT_READ_UNTRACKED after the list grows
    KOBALTE_PATCH=1 node drive.mjs       # served from source, patched: no warning after the list grows

Observed 2026-12-13: unpatched, `afterGrow` holds the `STRICT_READ_UNTRACKED` warning; patched, `afterGrow` is
empty, and selection and list updates are unchanged (`picked: Cherry`). The two `beforeGrow` warnings of the plain
app remain with the patch; the RX app does not produce them. The remaining work is upstream (Kobalte
2.0.0-alpha.4); the benchmark keeps the warning visible through its `known` entry until a release carries a fix.
