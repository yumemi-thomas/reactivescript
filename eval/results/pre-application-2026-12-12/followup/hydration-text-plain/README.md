# B4: a text hole hydrated without comparison, in plain Solid

The benchmark's `ssr-divergence` bad variant, reduced to plain Solid 2 with no ReactiveScript: one component,
`<h1>Hello from {where()}</h1>`, where `where()` answers `"the server"` on the server and `"the browser"` in the
browser. The two modules are written as Solid's compiler emits them (`app.server.js`, `app.client.js`), so no
compiler is involved. Solid is ref/'s pin (`ref/SOLID_NEXT`, `@solidjs/web` 2.0.3, development builds).

Run from the repository root, with ref/'s dependencies and Playwright's Chromium installed:

    node --conditions=development eval/results/pre-application-2026-12-12/followup/hydration-text-plain/drive.mjs
    node --conditions=development eval/results/pre-application-2026-12-12/followup/hydration-text-plain/drive.mjs --patched

Observed 2026-12-13:

- **Unpatched.** The served HTML is `<h1 _hk=0>Hello from <!--$-->the server<!--/--></h1>`. After hydration the
  page still shows `Hello from the server`, and the console is empty. The client's value is never shown until it
  changes, and nothing reports the difference.
- **Patched** (`--patched`, applied to the bundled copy of `web.dev.js` only). The console warns
  `Hydration text mismatch: the server rendered "the server", the client "the browser"` and the page shows the
  client's text.

## Cause

`@solidjs/web`'s development build adopts the server's text node for a string in two places, without comparing
the two:

- `insertExpression`, while its parent hydrates: a string in the array value returns `current`, the server's nodes
  (the path this reproduction takes; `current` is the hole's nodes, markers included).
- `normalize`, while `sharedConfig.hydrating`: a string item is replaced by the hydrating text node `prev`.

## Remaining work (upstream)

The proposed change is development-only: at both places, compare the adopted text node's `data` with
`String(item)` and, when they differ, warn and take the client's text (the patch in `drive.mjs` is a minimal
version). A production build keeps adopting without a comparison. This belongs in Solid. ReactiveScript emits its
text holes through Solid's `insert`, so it has no hook at the adopted node without wrapping Solid's DOM helpers,
and its `show(…)` call sees the value but not the node. Until Solid changes, the benchmark keeps its browser text
comparison (`hydrate` drive) and the `known` entry, and `pure` stays the author's assertion (10 SV-7c).
