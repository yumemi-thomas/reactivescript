# @rx-types/solid-i18next

ReactiveScript's shared, verified declaration of `solid-i18next` (`spec/09-modules.md`, MO-8k, MO-15c): rx-declare's draft
of the package, with its three hooks — `useTranslation`, `useLanguage`, `useI18n` — said above the draft as rows whose
`instantiates` rx-verify holds: called with no owner, Solid's development build says the context they read can only be
read under a reactive root. They are Solid primitives (a memo, signals, an effect over the instance's language), not
functions of their arguments: `pure` is false of them, and `import pure { useTranslation }` (review 10's e02, written
when no draft had a row for it) is not needed. `useTranslation()` answers `[t, i18n, ready]`: `t` a function, `i18n` and
`ready` `ref` parts, read as their values (`i18n.changeLanguage("fr")`, not `i18n().changeLanguage(…)`).
`index.verified.json` is rx-verify's record of what held, against the version it names, with the probe it ran
(`index.probe.mjs`).

No context word is written. The package's context has a default, the global `i18next` instance, which its README's
first examples use with no provider: with no provider the hooks neither throw nor warn (`uses(i18next)` a mismatch), and
`<Trans>` failed there only because the probe's global instance is not initialized — `uses(i18next)` on it would refuse
a correct program. Each is listed, with why, in `declarations/shared-not-held.json`.

It is found as an `@types` package is: `node_modules/@rx-types/solid-i18next/index.d.rx`, after a project's own
`rx-types/solid-i18next.d.rx` (which is read over it: `extend` rows add words, MO-8y) and before a draft generated from
the package's types. The rows it says more of come first; the rows after `//@ drafted below` are the draft's as
rx-declare wrote them, read as drafted (`import pure` lowers them, MO-8b).

The package ships its source as `index.jsx`; rx-declare reads it, and rx-verify runs it compiled by the project's Solid
compiler (its probe, which imports the provider, too). Not published to npm yet. Install it from this folder
(`npm i -D <path to the repository>/declarations/solid-i18next`), or copy `index.d.rx` to the project's
`rx-types/solid-i18next.d.rx`. Written by `declarations/shared.mjs` from a draft; `rx-tsc --rx-words` counts its words as
held by rx-verify's record (MO-15b).
