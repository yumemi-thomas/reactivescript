# Selective upstream comparison, 20 December 2026

This checks the working tree based on `0210027b` against the changes in
[solidjs/reactivescript bbe2a189…0e0934da](https://github.com/solidjs/reactivescript/compare/bbe2a189...0e0934da).
The tree already had local compiler, runtime, editor, port, package and
evaluation work. The base commit alone cannot reproduce these results.
No release version, compiler pin, package ABI, historical result or scenario
ID changed. The command examples below run from the repository root after
the usual [development setup](../../../CONTRIBUTING.md).

## What changed

### Reads and writes across calls

The four cases the fork previously accepted now fail in both Rust and the
TypeScript reference. [S-infer-called-action](../../../scenarios/S-infer-called-action.md)
includes the four reproductions from Ryan Carniato and Claude in
[#114](https://github.com/solidjs/reactivescript/pull/114) (`aa4c9388`) and
[#118](https://github.com/solidjs/reactivescript/pull/118) (`e4f9a073`).

| Operation | Diagnostic | Working alternative |
| --- | --- | --- |
| Read `latest count` after writing `count` in the same change | `STALE_OWN_READ` | Compute once, keep the local and write it |
| Call an action inside a functional setter | `ACTION_IN_SETTER` | Compute the replacement and call the action in the handler |
| Write, await in an action, then call a named action that reads the slot | `STALE_OWN_READ` at the call | Pass the new value as an argument |
| Use `() => add(issued + 1)` when `add` holds a write of its argument to `issued` | `LOST_UPDATE` | Read `latest issued` before the write |

The fork's AC-1h analysis already considers other writers to overlapping
paths. Keeping its `LOST_UPDATE` diagnostic preserves that coverage and the
existing guidance. Upstream calls this last case `STALE_NEXT_READ`.
Expression handlers now contribute the same facts as statement bodies.
Arguments forwarded through locals and named actions retain their origin.
Tracking scalar arguments separately keeps the existing post-await
`STALE_CAPTURE` checks for rows. A scalar copied out of a row can still
be stale. Read the field at the update or refresh the answer.

For AC-1d, the checker compares writes reaching each call with reads in
reachable local action bodies, including `latest`. It resolves source
bindings in each scope, compares paths and visits each named action once
per call. Disjoint fields and reads before a write remain valid. This
doesn't reconstruct foreign or dynamically selected bodies or propagate
all callee writes back into later caller statements. The setter check
resolves named calls inside a literal updater in their lexical scope.
The identity control in [S-action-reconcile](../../../scenarios/S-action-reconcile.md)
now takes both observations before either possible write. Its old second
test could itself read a preceding write. The expected frames are unchanged.

### Flush ordering and snapshots

* Ryan Carniato and Claude, [#122](https://github.com/solidjs/reactivescript/pull/122)
  (`0e0934da`). Each callback drains its effective writes and subsequent
  effect work before the next callback runs. The interpreter keeps the
  existing feedback limit across the step. [S-flush-order](../../../scenarios/S-flush-order.md)
  distinguishes two callbacks (`0:0 → 0:1 → 2:1`) from one callback writing
  both slots (`0:0 → 2:1`). The old interpreter skipped the intermediate
  instant. A nested registration follows both earlier callbacks
  (`0:0 → 1:0 → 1:2 → 3:2`). The interpreter checks each instant. Solid's
  runners compare the visible frame at the end of each flush chain.
  Server rendering checks the initial view. Event callbacks run after hydration.
  The existing fork [S-flush-2](../../../scenarios/S-flush-2.md) is separate.
* Claude and Claude Opus 5.5, [479074a3](https://github.com/solidjs/reactivescript/commit/479074a3).
  R-8 needs a read that actually runs. A skipped right operand of
  `&&`, `||` or `??`, or an unselected conditional arm, cannot protect a
  click. Rust and the reference evaluate literal conditions per local
  application. The `done` lane reads the value and reaches its error
  fallback. The `doing` lane would leave an unsafe button. The interpreter
  now routes attribute evaluation failures to the enclosing boundary,
  as the compiled view does. See [S-guard-conditional](../../../scenarios/S-guard-conditional.md).
  The new prop case covers direct fields supplied by named failing equations
  or questioned sources. Computed spreads, arbitrary forwarding through
  imports and general path proofs remain outside that check. Unknown
  conditions are treated conservatively. Dependency checks for guesses
  and first loads keep their separate rules.

### Other language and runtime changes

* Chris Gaafary and Claude Fable 5.2, [#103](https://github.com/solidjs/reactivescript/pull/103)
  (`80d83fe7`). The fork already applied functional writes at the path.
  Both compiled runtimes now reuse the existing `pathWrite` helper for the
  remaining inline case. [S-store-path-update](../../../scenarios/S-store-path-update.md)
  exercises plain, answered and guessed stores. The fork's own
  [S-store-9](../../../scenarios/S-store-9.md) retains its meaning.
* Ryan Carniato, Dev Agrawal and Claude (including Claude Opus 5.5),
  [#105](https://github.com/solidjs/reactivescript/pull/105) (`2babc86d`).
  Ported the string and template escape handling from Dev Agrawal's #98
  to both parsers. [S-surface-escapes](../../../scenarios/S-surface-escapes.md)
  exercises control, hex and Unicode escapes, surrogate pairs, escaped
  interpolation and line continuations. Malformed encodings are rejected.
  Ordinary JS imports already shadow similarly named built-ins and type-only
  exports already disappear from runtime bindings. Node API regressions
  cover both.
* **Setter drafts remain different.** W-1a borrows the input and W-6
  requires a replacement. Both `items => items.push(2)` and
  `items => { items.push(2) }` retain `MUTATION_IN_PLACE`. Use
  `items => [...items, 2]`. Adopting #105's mutable draft and void return
  would require changing ownership, the projected setter type, runtime and
  oracle identity handling together. Explicit equation drafts and library
  callbacks declared with MO-10i keep their current rules.
* **Eagerness remains different.** The fork's E-3 and E-8 are demand based.
  With an unused `answer = await fetch("probe")`, the interpreter starts no
  request and the compiled Solid memo starts one on mount. With a reader,
  both start one. Run [demand.mjs](demand.mjs) below. Adopting #105's
  eager rule would change which requests, failures and holds a program
  observes. Local equations also have their own demand cache. The async
  guide now explains how an equation can join holds, how a view can show
  the served value and why one record provision couples its fields.
* Ryan Carniato and Claude, [#107](https://github.com/solidjs/reactivescript/pull/107)
  (`de2d6636`). The fork already reads an element ref once, untracked,
  and gates both harness registries on conformance mode. A non-tail await
  still uses `reg` to associate hoisted flights with the getter for refresh.
  The web runtime consumes that entry into a WeakMap. Keeping this route
  preserves the existing runtime ABI. Tests cover the emitted call count,
  the untracked ref and 100 factory mounts and disposals with no scenario
  accessors retained. This checks registry access. Heap usage was not measured.

### Tooling and scope

| Change and author | Decision and evidence |
| --- | --- |
| [#91](https://github.com/solidjs/reactivescript/pull/91) Brenley Dueck, `ed6dba2d` | The recovery parser already checks progress and EOF. Added an unfinished-handler regression to the Rust parser. |
| [#95](https://github.com/solidjs/reactivescript/pull/95) Chris Gaafary and Claude Fable 5.2, `2a4e7014` | Only a successful module build can be reused. Retain watch information. Test a removed and restored dependency against a fresh compiler, including the entry and dependency views. |
| [#68](https://github.com/solidjs/reactivescript/pull/68) Brenley Dueck, `4fc63b4f` | The plugin exposes a hot-update hook. Dependency component swaps also require compiler metadata, factory replay and a runtime `/hot` export. Deferred until replay can preserve host checking, module setup and disposal across the fork's dependency graph. Current reload behavior remains. |
| [#92](https://github.com/solidjs/reactivescript/pull/92) Stefan Kopco, `e32afad4` | All seven upstream Zed queries ran against the fork grammar. The extension pins another grammar revision, updates its npm server automatically and selects a TypeScript SDK. A fork integration needs the native tsrs mapper, trusted package selection and compatible server packaging. No Zed extension was installed or shipped. |
| Playground and site, Brenley Dueck, simonzeiger and Ryan Carniato | WASM app emission and the optional projection skip serve the playground. Kept the editor's existing WASM request and projection contracts. Deferred the playground, reverse conversion, site styling, links and deployment. |
| Board trials, release and maintenance | Kept existing trial data and grading history intact. Excluded upstream study regrades, board-v2 changes, release automation, public version changes, changesets and unrelated lockfile updates. |

## Paired microbenchmarks

[Run the benchmark](../../micro/README.md) from Ryan Carniato's
[#104](https://github.com/solidjs/reactivescript/pull/104) (`89beb14c`).
The README retains the link to Exact's original paired authoring research.
The counter tasks differ in whether to keep the old or new value.
The card tasks differ in whether the ID appears immediately or on settlement.
The interpreter checks sequential adds and overlapping adds answered in either
order. The scorer distinguishes syntax errors, refusals, runtime errors,
accepted wrong results, missing responses and successful repairs.

```sh
node --test eval/micro/*.test.mjs
node eval/results/upstream-2026-12-20/fixtures.mjs
```

Nine tests passed, including cross-pair answers that check successfully but
show the wrong result. [fixtures.mjs](fixtures.mjs) builds an eight-slot
plan with seed `seed-1` in a temporary directory, checks all missing slots,
then supplies fixed answers. The ten submitted snippets agree with native
`rxc check --json` and the reference. Six first answers pass, two intentionally
fail (`STALE_OWN_READ` and `LOST_UPDATE`) and both repairs pass. The CLI example
also produced a refusal and a passing repair. These are deterministic fixture
checks. No author sessions ran and no guidance effect can be estimated.
The full verifier includes the micro tests and tracks their source files
for targeted verification.

## Solid versions and reproducible checks

The normal build keeps `ref/SOLID_NEXT` and the Rust compiler together at
`c6b68980dfd19825eb7e5a072a4fd91ce436ace1` (Solid 2.0.5). The fork shares Oxc
nodes with the compiler. Changing that pin calls for a separate compiler
and dependency review. The runtime peer range admits 2.0.6.

```sh
node --conditions=browser --conditions=development eval/results/upstream-2026-12-20/demand.mjs
sh eval/results/upstream-2026-12-20/solid206.sh
```

[solid206.sh](solid206.sh) creates disposable runtime and reference copies,
installs npm `solid-js`, `@solidjs/web`, `@solidjs/signals` and
`@solidjs/universal` at 2.0.6, checks the versions and keeps the local
compilers. It uses the existing Playwright installation and requires
Chromium and npm access. Only those four Solid packages are pinned by
the script. Its results cover runtime compatibility with this compiler.

* The runtime passed five stream tests and 76 checks including teardown,
  keyed writes and duplicate keys.
* Against unchanged expectations the oracle passed 288 of 289 scenarios.
  At [S-solid-44](../../../scenarios/S-solid-44.md) instant 3 the pending
  flag became true, exactly the normative frame. The script first checks
  that difference, then removes only the old DV-22 override in the scratch
  copy. The oracle and compiled runners each passed all 289 scenarios with
  10 and 4 remaining recorded divergences respectively. The 2.0.5
  expectation stays in the repository.
* Nine streamed SSR and hydration cases passed on 2.0.6, including
  S-solid-44, S-effect-store-1, S-region-7, S-store-7 and the five new
  scenarios. The full SSR run uses the fork's pinned version.

## Reproduction on the fork

This run used macOS, Node 26.15.1 and Rust 1.99.1. The first full round
found that the setter field violated the checker module boundary. The
closure checker now owns a private stack. The layer test is unchanged.

```sh
RX_VERIFY_JOBS=5 node scripts/verify.mjs full
node bench/run.mjs --check --strict
node compiler/test/vite-cache.mjs
node compiler/test/vite.mjs
node compiler/test/vite-types.mjs
(
  cd ref
  node run.ts S-flush S-guard-conditional S-infer-called-action S-store-path-update S-surface-escapes S-action-reconcile
  for mode in '' --spa --whole-program --editor --lower --project; do node crate.ts $mode || exit 1; done
  for name in S-flush-order S-guard-conditional S-infer-called-action S-store-path-update S-surface-escapes; do
    node --conditions=browser --conditions=development oracle/run.ts "$name"
    RX_CRATE=1 node --conditions=browser --conditions=development compile/run.ts "$name"
    RX_CRATE=1 node ssr/run.ts "$name"
  done
)
```

The two extra Vite tests require the fork's
[frontend-resolve plugin](https://github.com/yumemi-thomas/solid-vite-plugin/commit/27e56eddcf0875da982ac1613b37072684d7f3e3).
A disposable build of that revision passed all seven watch checks and six
host-resolution checks. The ordinary 3.0.1 plugin passed the three frontend
type tests and 28 Vite 8.1.5 build, development and browser checks. Those
cover current reload and recovery behavior. They do not demonstrate
component-preserving dependency swaps.

```sh
(
  set -e
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  git clone -q --single-branch --branch frontend-resolve https://github.com/yumemi-thomas/solid-vite-plugin.git "$tmp/plugin"
  git -C "$tmp/plugin" checkout --detach 27e56eddcf0875da982ac1613b37072684d7f3e3
  (cd "$tmp/plugin" && pnpm --filter @solidjs/vite-plugin install --frozen-lockfile --ignore-scripts && pnpm exec rolldown -c)
  SOLID_VITE_PLUGIN="$tmp/plugin" node compiler/test/vite-watch.mjs
  SOLID_VITE_PLUGIN="$tmp/plugin" node compiler/test/vite-hosts.mjs
)
RX_WASM="$PWD/compiler/target/wasm32-unknown-unknown/release/reactivescript.wasm" node bench/editor.mjs
(cd tooling/rx-language-server && node ../../scripts/tsrs-probe.cjs "$(node -p 'require("./src/native.js").backend().binary')")
npm --prefix tooling/vscode-rx run build
(cd tooling/vscode-rx && SERVER=dist/server.js node ../rx-language-server/test/run.js)
npm --prefix tooling/tree-sitter-rx test
(cd tooling/tree-sitter-rx && node scripts/parse-all.mjs)
(
  set -e
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' EXIT
  git archive e32afad4 tooling/zed-rx/languages | tar -x -C "$tmp"
  mkdir "$tmp/parsers"
  printf '{"parser-directories":["%s/parsers"]}\n' "$tmp" > "$tmp/config.json"
  cd tooling/tree-sitter-rx
  for q in queries/highlights.scm "$tmp"/tooling/zed-rx/languages/reactivescript/*.scm; do
    node_modules/.bin/tree-sitter query -q --config-path "$tmp/config.json" "$q" ../../examples/*.rx
  done
)
```

Tree-sitter passed 87 corpus cases. On disk, 17,853 files included generated
outputs, negative tests and 839 printed signatures. Every module and
declaration the compiler parsed also parsed without an error or missing
node in the grammar. The file count depends on local build artifacts.
The WASM benchmark parsed and checked 1,051 modules cold, 0 and 0 unchanged,
1 and 1 on a private edit, and 1 and 3 on an effect change. The tsrs
probe covered valid code, type errors, host mismatches, parse errors and
virtual declarations. The bundled VS Code server passed 82 checks.

## Verification results

All 79 commands across the five setup commands and 48 test groups passed
in 514.02 seconds. The verifier wrote its success checkpoint. After it
finished, the surrounding zsh command attempted to assign its exit code
to the read-only variable `status` and exited with an error. The captured
verifier log has all 49 success lines including setup. A fresh targeted
plan found zero changed inputs.

[Scenario output](cases.txt) records the refusals, controls, Rust-compiled
frames, hydration and the Solid version probe. [Verification output](verification.txt)
includes the group results and generated test summaries.

| Check | Observed result |
| --- | --- |
| Rust tests including the installed declaration test | 112 passed |
| Rust and reference parsing, diagnostics, signatures and model | 1,742/1,742 in each of normal, SPA and whole-program modes |
| Editor parity, projection, lowering | 1,742 incremental results matched fresh runs, 684 projections matched and 461 lowering cases agreed with 1,653 checked maps |
| Additional parity and recovery | 8,839 node programs, 11,909 type programs and 60,484 truncated programs |
| Interpreter | 289 scenarios and 35 unit cases passed |
| Oracle, compiled and streamed SSR | 289 each, no skips. The pinned oracle and compiled runner retain 11 and 5 recorded divergences respectively |
| Rust-generated code for the five new scenarios | Five compiled and five streamed SSR cases passed with hydration |
| Strict benchmarks | 72/72 good, 108/108 type, 121/121 runtime, 111/111 bad and 8/8 unrepresentable checks. Declaration totals stayed at 207 hand-written words and 133 uses of `any` |
| Cross-package | Runtime, compiler contracts and ABI, libraries, browser hosts, language server and six port suites passed. The draft and Vite cache suites passed 36 and 16 checks respectively |

Generated safety tests are conservative. The four extended runs reported
10, 263, 285 and 272 valid programs rejected. The three handler runs
reported 63, 417 and 401 safe handlers wrongly rejected. Those summaries
match the pre-port verification logs exactly, including zero missed
refusals, crashes or Rust/reference disagreements in the tested sets.
The counts exclude separate language restrictions and do not establish
soundness for arbitrary programs.
