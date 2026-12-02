# @rx-types/solidjs__router

ReactiveScript's shared, verified declaration of `@solidjs/router` (`spec/09-modules.md`, MO-8k, MO-15c): rx-declare's draft
of the package, written again with the words its reading of the code cannot prove — the context `router` its hooks
read and `createRouter` provides — each shown by running. `index.verified.json` is rx-verify's record of what held,
against the version it names, with the probe it ran (`index.probe.mjs`).

It is found as an `@types` package is: `node_modules/@rx-types/solidjs__router/index.d.rx`, after a project's own
`rx-types/@solidjs/router.d.rx` (which is read over it: `extend` rows add words, MO-8y) and before a draft generated from
the package's types. The rows it says more of come first; the rows after `//@ drafted below` are the draft's as
rx-declare wrote them, read as drafted (`import pure` lowers them, MO-8b).

With it, a hook of `@solidjs/router` in a component rendered outside `createRouter` is `CONTEXT_NOT_FOUND`, with no word
written by the program (known limit R1, closed for this package).
Since 2026-12-02 it also says that `createRouter` nests each route's `children` in its `component`
(`nests(children in component)`, held by the probe's scene): a page under a layout route that wraps `{props.children}`
in `errored` and `loading` is covered by those regions. Write the root layout as a layout route with no path,
`{ component: Layout, children: [ … ] }`; the README's render-prop child, `<Router>{view (p) { … }}</Router>`, is not
taken (spec/09 MO-11k).

Not published to npm yet. Install the tarball `node scripts/pack-local.mjs` makes (README, *Install*), or this folder (`npm i -D <path to the repository>/declarations/solidjs__router`), or
copy `index.d.rx` to the project's `rx-types/@solidjs/router.d.rx`. Written by `declarations/shared.mjs` from a draft;
what rx-verify did not hold is not written (`declarations/shared-not-held.json`). `rx-tsc --rx-words` counts its
words as held by rx-verify's record (MO-15b).
