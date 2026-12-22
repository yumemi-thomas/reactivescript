# RX package safety audit, 17 December 2026

The current checker accepts pure RX consumers that retain a closed region's state. Moving just one callback helper out of the consumer module also loses a feedback diagnostic. Neither case requires JavaScript claims. The first affects local code too. The second begins at a source import.

Reviewed working tree based on 0210027b. Release rxc SHA-256 7f59422a7f802b048add2545a9c648f2645ce4dc65026bf3ac187e3f8cfb89e1. Solid 2.0.5 from the benchmark workspace. Chromium, development and production.

## 1. High priority — callbacks outlive a disposed region

In the leaf package, register appends a callback to exported module state. The following RX action passes an argument to the callback in a record.

```rx
export source kept: (() => number)[] := []
export action register(read: () => number) { kept := [...kept, read] }
export action pack(o: { send: (read: () => number) => void }, read: () => number) {
  o.send(read)
}
```

In a child region with local source n, a click runs `pack({send:register}, () => n)`. Closing the region runs its cleanup, which marks it disposed. A separate parent click then calls `kept[0]()`. Both builds displayed 7 after disposal. The capture-free control returned 9. The other successful escapes were `pair({send:register,read:() => n})` and `[register].forEach(f => { f(() => n) })`. See retain-5-false, retain-3-false and retain-8-false in matrix.json and runtime.json. The suffix is the capture-free flag.

Nine of twelve escaping variants were refused, including direct registration and passing the receiver as an ordinary parameter. All twelve capture-free controls passed. Both checkers accepted the three escapes even with every definition in one file. Strict rx-tsc also passed the installed examples through two re-exports. A manual negative control passing 3 to invoke instead of a function gave TS2345.

The relay discovery in compiler/src/check/stores.rs (kept_calls, relay_parameter) expects a receiver that resolves to a parameter identifier. Both pack and pair print without a relay obligation. Preserve the receiver and argument field paths and account for the callback element supplied by forEach. When a receiver might retain a shorter-lived callback and its behavior cannot be established, refuse the transfer. Keep immediate and capture-free positive controls.

## 2. High priority — an imported action can hide a feedback edge

```rx
export action invoke(f: () => void) { f() }
export default component App() {
  source count := 0
  action bump() { count := count + 1 }
  effect (count) { if ($0 < 4) { invoke(bump) } }
  <p>{count}</p>
}
```

Both checkers report EFFECT_WRITES_OWN_SOURCE. Move only invoke into a second RX file and import it. Both accept, including from a built package and through either barrel (isolated.json). In the larger matrix the same loss occurs for a callback closure, a local alias and a generic identity wrapper. Direct bump() remains refused in every layout. The separate forEach variant passes even locally.

In the browser test, count and bump are also exported by the leaf. Both accepted feedback shapes drove the counter from 0 to 4 without input. The explicit bound makes this a safe demonstration of self-triggering, not proof of an infinite loop or a failure of the runtime limiter.

compiler/src/check/runs.rs (follow) consults local action bodies for called parameter positions. The generated row is just `export action invoke(f)`. Rebuilding the leaf with an empty body and restoring it changed the browser JS while leaving the RX signature, TS declaration and contract manifest byte-identical. Neither change invalidated the barrels (swap.json). A per-export hash cannot distinguish facts its input omits.

Carry immediate callback invocation positions through source imports, signatures and re-exports, compose them with writes at call sites, and include them in the fingerprint. Test a dependency update from ignoring to invoking the callback. Distinguish deferred handlers from callbacks invoked during apply.

## Coverage

53 targeted programs, 244 program/layout pairs checked by each checker, zero Rust/reference diagnostic-code-set disagreements. The separate isolation test adds five pairs. This is a targeted sample, not an ecosystem detection rate.

| Port | RX checks across source, installed, one and two re-exports |
| --- | --- |
| Kobalte | ImageFallback orphan refused, inside Image accepted |
| UI SDK | AccordionHeader orphan refused, inside root and item accepted |
| Formisch | createForm in a click refused, setup binding accepted |
| TanStack Query | missing client refused, provider accepted |
| TanStack Router | missing router refused, provider accepted |
| Solid Primitives | dropped makeTimer in a click refused, setup and effect accepted |
| Tracker UI | rejecting Pager callback refused, ordinary callback accepted |

All 21 port programs kept the same result across the four layouts. For both TanStack ports, indirect hook calls were refused for instantiation placement before the provider rule. Those cases do not establish context tracking through aliases. Several fixtures use placeholder configs and test RX diagnostics only. They are not full TypeScript or runtime integrations. In an additional installed browser control, Tracker Pager advanced 1 to 2 and the native timer count went 1 to 0 on region disposal in both modes (ports.json). Strict trust for this control still requires host declarations. The six pure RX browser cases passed strict consumer checking with skipLibCheck enabled and no package trust override.

Existing compiler/test/safety.mjs passed 370 programs and compiler/test/contracts.mjs passed its installed graph checks. No full CI, SSR, other browsers, or exhaustive audit of every port export. A preliminary production bundle using the ports directory's sibling Solid checkout failed during startup reading guideUrl. The recorded runs use the benchmark's installed Solid packages in both modes.

## Reproduce

Run from the repository root with the built release compiler, runtime, language server, prepared ports, benchmark workspace and compiler Playwright browsers. The harness copies six built ports, rebuilds Tracker domain and UI from source because the local Tracker dist was old, and builds fresh forwarding packages. Only package.json and dist are installed. The custom packages are built separately. The browser harness uses the installed benchmark Solid packages and the checkout runtime. The scripts refresh this directory's JSON files and remove their temporary package workspace on success.

```sh
node compiler/test/safety.mjs
node compiler/test/contracts.mjs
node eval/results/package-audit-2026-12-17/audit.mjs
```

The harness records observations including accepted counterexamples. A successful exit alone is not a safety gate. When fixing the issues, promote the counterexamples to assertions in the compiler suites.
