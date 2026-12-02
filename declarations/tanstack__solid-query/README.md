# @rx-types/tanstack__solid-query

ReactiveScript's shared, verified declaration of `@tanstack/solid-query` (`spec/09-modules.md`, MO-8k, MO-15c): rx-declare's draft
of the package, written again with the words its reading of the code cannot prove — the context `queryClient` its hooks
read and `QueryClientProvider` provides — each shown by running. `index.verified.json` is rx-verify's record of what held,
against the version it names, with the probe it ran (`index.probe.mjs`).

It is found as an `@types` package is: `node_modules/@rx-types/tanstack__solid-query/index.d.rx`, after a project's own
`rx-types/@tanstack/solid-query.d.rx` (which is read over it: `extend` rows add words, MO-8y) and before a draft generated from
the package's types. The rows it says more of come first; the rows after `//@ drafted below` are the draft's as
rx-declare wrote them, read as drafted (`import pure` lowers them, MO-8b).

With it, a hook of `@tanstack/solid-query` in a component rendered outside `QueryClientProvider` is `CONTEXT_NOT_FOUND`, with no word
written by the program (known limit R1, closed for this package).
Since 2026-12-02 that includes `useMutation` (its probe mutates: the hook reads its client then), and `useMutation`'s
`onSuccess`, `onError` and `onSettled` are `handler` (called later, with no owner and outside tracking, held): a closure
there may write the program's sources and call `invalidateQueries` with no word of yours.

Not published to npm yet. Install the tarball `node scripts/pack-local.mjs` makes (README, *Install*), or this folder (`npm i -D <path to the repository>/declarations/tanstack__solid-query`), or
copy `index.d.rx` to the project's `rx-types/@tanstack/solid-query.d.rx`. Written by `declarations/shared.mjs` from a draft;
what rx-verify did not hold is not written (`declarations/shared-not-held.json`). `rx-tsc --rx-words` counts its
words as held by rx-verify's record (MO-15b).
