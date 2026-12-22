# Declarations for existing Solid packages: where drafting stands, and shared verified declarations

An `.rx` program can import a Solid package written in TSX or TypeScript once something says, in `.d.rx` rows, what
the package's types cannot: which context a component reads and fails without, which callbacks run later (where a
closure may write sources), what a promise rejects with, what is pure. This document records what `rx-declare` now
does about that (phases 1 and 2, implemented), measures it on six real entry points, and proposes phase 3: reusable,
versioned, verified declarations shared between projects, with AI-assisted review of the decisions a draft leaves open.

## 1. Phase 1: draft what the app imports (implemented)

`rx-declare <module>` drafts the names the project's `.rx` files import from the module, not the whole module
(`src/usage.js`; README *Drafting a declaration*):

- **Usage.** Named imports with `as` aliases, `type` imports, default imports and named re-exports
  (`export { X } from "pkg"`), through relative `.rx` imports, from every `.rx` under the current directory or the
  entries `--app` names. An import clause the scanner cannot read, or no importer, drafts the whole module and says so:
  unknown usage never narrows a draft.
- **Transitive needs.** A compound object's parts (`Dialog.Trigger`), types a row names, error classes evidence shows a
  row throwing, contexts the rows read or a shown decision asks about.
- **Covers.** `//@ covers <names>` (or `*`) records what was asked. Generated drafts (`node_modules/.rx-types`, MO-8l,
  format 5) are current only when their header matches *and* they cover every name the program now imports; otherwise
  they are redrafted for the union of the old and new names, so a new import never reuses an incomplete draft, and two
  programs sharing one `node_modules` do not take turns. A name the module does not export is covered once, with a
  `// NOT IN` line, rather than redrafted forever.
- **Readability.** Overlay rows by default (`export fn f(...)`: TypeScript keeps generics and overloads); one TODO per
  decision, naming every row it covers (rows with one declared signature share it: `Root` and its alias, a re-exported
  copy); the header counts decisions; contexts appear only when a shown row reads them.
- **Compatibility.** `--all` drafts every export; `--legacy` writes the previous format byte for byte (whole module, full
  signatures unless `--overlay`, no evidence). The bench's `draftOf` passes `--legacy`, so scorecard words do not move:
  all 28 bench declarations (including the two `--run --dom` Kobalte drafts) were compared, old tool against
  `--legacy`, and are identical.

## 2. Phase 2: evidence from the installed code (implemented)

`src/evidence.js` reads the package's installed JavaScript with TypeScript's parser. It runs nothing. It follows each
export through the package and the packages it imports (bounded: 600 files, depth 7, merged summaries capped), and
records every finding with file and line. Only Solid's own API is known by name, and only as an import from `solid-js`
or `@solidjs/web` (named, namespace, or a bundler's namespace object); a library's function names (`useX`, `onX`) carry
no weight.

| finding | written as | why that direction |
|---|---|---|
| `useContext(C)` guarded by a throw or warning, directly or through a helper that guards its argument (`invariant`) | `uses(c)` + `export context c`, evidence line | refuses more programs: a wrong one is a false error, never a missed one |
| Solid primitives created when called | `instantiates`, evidence line | refuses more |
| a read with no guard and no default, of an exported context | TODO "nothing checks for a provider" | the read may tolerate `undefined` |
| a read with a default, or of a context the app cannot name | nothing | nothing for the app to decide |
| rendering `C` with a value around `props.children` | TODO with the evidence; `provides` only once `--run` confirms it | `provides` accepts more programs |
| a callback called from a DOM listener, a timer, a promise continuation, after an `await`, an effect's second function | TODO with the evidence ("called later") | `handler` accepts more |
| a callback called while a memo or effect computes | a note: it stays pure | already the safe default |
| `async`; error classes thrown on the synchronous path | beside the rejects question | narrowing `rejects` accepts more |
| a call it cannot follow | counted, and shown beside the conclusion it bears on | uncertainty stays visible |

Purity is never inferred, from a name or from code. A context the package provides to its own parts (a dismissable
layer inside a dialog) asks the app nothing.

`--run` (opt-in: it executes the package) now validates the evidence: every row with an evidence `uses` is rendered or
called with no provider, then under each provider the evidence or module offers. A provider under which the failing
reader runs is **confirmed** and gets `provides(…)`. A reader that runs without any provider is **not confirmed** and keeps
its `uses`: one run that did not fail proves nothing (the read may sit on a branch the run did not take). A reader that
fails under every provider is **not settled**. `--stats` counts all three.

`test/evidence.js` (62 checks) holds each contract beside a negative control: a local function named `useContext`, a
read with a default, an unguarded read, a name-only `onX`, a callback passed to code it cannot follow, a `use*` with no
primitives, a branch-guarded read that one run does not reach.

## Measured

Six entry points, each with a representative application (the bench programs that use them, a one-button app for the
button). Rows are `export` rows; "TODO lines" are `// TODO` lines (in the legacy format one per row and question; in the
new one, each is one decision). "Evidence" counts decisions that carry what the code showed.

| entry | before: whole module, legacy (rows / TODO lines) | whole, types only (rows / decisions) | whole, with evidence | app, types only | app, with evidence | app: `uses` / `provides` rows, before → after `--run` | `--run`: confirmed / not confirmed / not settled |
|---|---|---|---|---|---|---|---|
| `@kobalte/core/button` 2.1.0 | 6 / 0 | 6 / 0 | 6 / 0 | 1 / 0 | 1 / 0 | 0 / 0 → 0 / 0 | 0 / 0 / 0 |
| `@kobalte/core/dialog` 2.1.0 | 45 / 8 | 45 / 6 | 46 / 6 (2 with evidence) | 8 / 3 | 9 / 4 (2 with evidence) | 7 / 0 → 7 / 1 | 7 / 0 / 0 |
| `@formisch/solid` 1.3.0 | 92 / 21 | 92 / 21 | 92 / 21 (1) | 3 / 3 | 3 / 3 (1) | 0 / 0 → 0 / 0 | not run (below) |
| `@solidjs/router` 2.0.1 | 88 / 45 | 88 / 45 | 89 / 30 | 4 / 6 | 5 / 5 | 1 / 0 → 1 / 0 | 1 / 0 / 0 |
| `@tanstack/solid-query` 6.0.0-rc.6 | 173 / 43 | 173 / 43 | 174 / 37 (4) | 4 / 10 | 5 / 6 (1) | 3 / 0 → 3 / 0 | 2 / 1 / 0 |
| `@tanstack/solid-router` 2.0.0-rc.12 | 294 / 82 | 294 / 82 | 295 / 64 (3) | 8 / 7 | 9 / 6 (1) | 3 / 0 → 3 / 0 | 0 / 0 / 3 |

Reading the table:

- **Scope is most of the gain.** An application's draft is 1–9 rows with 0–6 decisions, against 6–294 rows and 0–82
  TODO lines for the whole module. (+1 row with evidence: the `export context` row the `uses` rows need.)
- **Evidence settles context questions in the safe direction.** On `@solidjs/router` 15 "which context does this hook
  read?" TODOs become `uses(router)` with file and line (45 → 30); on TanStack Router 18 (82 → 64). Each such row also
  notes how many calls the pass could not follow (another read there would not show).
- **Consolidation.** Dialog's whole-module TODO lines go 8 → 6 decisions where rows share a signature.
- **Verified behaviour.** The dialog app's draft (no run) refuses `<Dialog.Trigger>` outside `<Dialog>`
  (`CONTEXT_NOT_FOUND`), which a types-only draft accepts. After the one remaining decision the app needs
  (`onOpenChange` → `handler`), the app checks clean (`rxc check`); before it, the compiler refuses the write in the
  callback (`ACTION_CALLED_IN_OWNED_SCOPE`): an open decision fails closed. The button app checks clean as drafted.
  `--run` confirmed the 7 dialog parts' reads and `Dialog provides(dialog)`, two of Query's reads and the router's read
  (each fails with no provider and runs under the exported context). `QueryClientProvider`'s provision stays a TODO with
  its evidence: it needs a real `client` to render, which the run does not invent. The one Query reader "not
  confirmed" (`useMutation` reads its client inside a memo, later than a first run) keeps its `uses`.

Remaining decisions are real ones the code does not settle: `onOpenChange` and the dialog's outside-interaction
callbacks (they reach the DOM through returned setters and ref callbacks the pass cannot follow), `pure` for every hook,
`pending fails` on query results, rejects classes, and TanStack Router's `RouterProvider`, which provides its context
around what it renders rather than around children (shown as an "inside" provision TODO).

Known limits:

- Formisch's build imports `solid-js/web`, which Solid 2.0.5 does not export, so `--run` cannot load it in Node (the
  static pass reads it fine).
- TanStack Router's readers are "not settled": every provider the run can build fails with a `TypeError` from a missing
  router instance; building a router to run under is the app's job, not the drafter's.
- Minified single-line bundles (Query) are cited by line and column.
- The pass follows code, not data: a callback stored in an object and called from elsewhere, a context read behind a
  call through a value it cannot resolve, or a dynamic property, stays unknown (counted, never guessed).

### Repeating the measurement

```sh
cp -R tooling/rx-language-server/scripts/declare-measure /tmp/measure     # the six apps, entries.json, exact versions
(cd /tmp/measure && npm install --offline --no-audit --no-fund)           # or without --offline, from the registry
node tooling/rx-language-server/scripts/declare-measure.js \
  --project /tmp/measure --entries /tmp/measure/entries.json [--run] [--json out.json]
```

`--run` executes the packages (happy-dom globals); without it the table stops at the static columns. The script never
edits the project; each cell is one `rx-declare … --stats` invocation. To compare against the previous tool, the "before"
column is `--legacy --overlay`, which is byte-identical to it.

## 3. Phase 3 proposal: shared, versioned, verified declarations

A draft plus a person's decisions is work every project using the same package version repeats. Phase 3 makes that
work a reusable artefact whose trust is explicit and checked, not assumed.

### 3.1 The artefact

A **declaration record** for one package version and entry point:

```
//@ for @kobalte/core 2.1.0                        exact version; ranges only by re-verification (3.3)
//@ entry @kobalte/core/dialog
//@ types sha256:…                                 hash of the .d.ts closure TypeScript resolved (what overlays rest on)
//@ impl sha256:…                                  hash of the implementation files the evidence pass read
//@ covers *                                       shared records cover the whole entry, never an app's subset
//@ decided Dialog.onOpenChange handler  by:<reviewer> evidence:<ref>   one line per decision a person or tool made
export component Dialog(...) provides(dialog)
…
```

- Rows are ordinary `.d.rx`. Every word that *weakens* checking (`pure`, `handler`, `provides`, a narrowed `rejects`)
  carries a `//@ decided` line naming who decided it and on what evidence: a static finding (file:line + impl hash), a
  run (`rx-verify` record id), or a person's reading. Words that only strengthen (`uses`, `instantiates`) need no
  decision line, but keep their evidence line.
- Records cover the whole entry (`covers *`). App-scoped drafts stay local; a shared record that is incomplete would be
  reused as if it were complete, which phase 1 exists to prevent.

### 3.2 Verification levels

Each weakening decision has a level, shown by `rx-audit` and enforceable with `--strict` (today's audit already separates
trust from probe evidence, README *Overlays and verification*):

1. **asserted**: a person or an AI reviewer said so, with no check; `rx-audit --strict` rejects it.
2. **read**: backed by static evidence whose `impl` hash matches the installed package.
3. **probed**: an `rx-verify --record` probe ran (callback timing, provider confirmation, rejection class) against this
   exact version; the record id is on the line.
4. **reviewed**: (2 or 3) plus a second, independent reviewer signed it.

`uses` and `instantiates` need no level: they can only cause a false error, which the user sees and can override in a
local `rx-types/` file.

### 3.3 Caching and invalidation

- Key: `(package, exact version, entry, types hash, impl hash, rx-declare format)`. A record whose `types` hash differs
  from the installed `.d.ts` closure is stale for its overlay rows (TY-6 would catch a mismatch anyway); one whose
  `impl` hash differs demotes every **read**-level decision to **asserted** until re-read.
- Version ranges are earned, not declared: a new patch version reuses a record only if `rx-declare --all` over it
  produces the same rows and the evidence pass reproduces every **read** decision (same findings, new file:line).
  Otherwise the differing decisions are reopened as TODOs in a new record, the rest carry over.
- Local precedence stays as today: project `rx-types/` > package-shipped `.d.rx` > shared record > generated draft.
  A generated draft is still produced when no record matches, scoped to the app.
- The language server caches records per key under `node_modules/.rx-types/records/`; nothing is refetched while the
  key matches.

### 3.4 Distribution

- **Registry**: a git repository (or an npm scope such as `@rx-types/*`, mirroring DefinitelyTyped's model) of records,
  one directory per package, one file per `version/entry`. Records are content-addressed by the key above; an index maps
  `(package, version)` to record hashes.
- **Provenance**: each record is signed by the publisher (Sigstore or npm provenance); the language server verifies the
  signature and refuses an unsigned record above the **asserted** level.
- **Package-shipped**: a package author ships `.d.rx` beside its build (already supported); the registry accepts the
  same files, so a record can move upstream.
- **Opt-in fetch**: nothing is downloaded unless configured (`rx({ declarations: "registry" })` or an `.rxrc` entry);
  offline projects use vendored records. No package code is executed to install a record.

### 3.5 AI-assisted review of open decisions

A draft's TODO lines are precise questions with evidence attached; that makes them a good fit for an assistant, under
rules that keep the assistant from becoming the trust anchor:

- **Input**: the TODO, its evidence lines, and the implementation excerpts at the cited file:line (bounded context). The
  assistant answers with a decision and a cited justification (file:line it relied on), or "cannot tell".
- **Output level**: an assistant's decision is **asserted** at most. It can be raised only by a check that does not
  depend on the assistant: a probe it proposes and `rx-verify` runs (level 3), or a person's review (level 4).
- **Direction rule**: the assistant may propose strengthening words freely; a weakening word (`pure`, `handler`,
  `provides`, narrowed `rejects`) is never written to a shared record without level ≥ 2. In a local project the user may
  accept an asserted decision, and `rx-audit` keeps it visible as asserted.
- **Adversarial check**: a second model (or a second prompt with the opposite burden of proof) must fail to find a
  counter-example in the cited code before a decision is offered for review; disagreements stay TODOs.
- **Calibration**: the bench's declarations and `test/evidence.js`'s negative controls form a held-out set; an
  assistant configuration is used for review only while its asserted decisions on that set have no weakening error.
- **Audit trail**: every assistant-made line records model id, prompt hash and the evidence it cited, so a later
  reviewer can replay it.

### 3.6 Suggested order

1. Record format: `//@ types`/`//@ impl` hashes and `//@ decided` lines in `rx-declare` output; `rx-audit` reads levels.
2. `rx-verify` probes for the three weakening questions the evidence pass already locates (callback timing at the cited
   site, provider confirmation as `--run` does now, thrown class at the cited throw).
3. Local record cache and invalidation by hash; re-verification for new patch versions.
4. Registry with signed records, starting with the six packages measured here.
5. AI review as a TODO-resolution assistant in the language server (code action), producing **asserted** lines only,
   with the calibration set gating it.

Open questions: whether `impl` hashes should cover transitive dependencies the evidence pass read (they change what a
finding cites; proposal: yes, the read closure); how records for SSR (`--target ssr`) builds differ; and whether
package authors should be able to sign records for their own packages at level 4 without an independent reviewer.
