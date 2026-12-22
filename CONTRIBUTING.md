# Contributing

ReactiveScript is an early-stage language design. The spec is the product;
the reference implementation in `ref/` exists to check it.

## How claims are made

Every behaviour claim is either a numbered rule (`E-n`, `H-n`, `AC-n`, …;
see the README's *Rule IDs*) or a scenario under `scenarios/`
(program → actions → frames → verdict). A change to the language comes
with the rule it adds or amends and at least one scenario that shows it.
`scenarios/TEMPLATE.md` is the starting point for a new one.

Decisions recorded in the spec as *ruled* with a date are settled; please
open an issue rather than a PR to revisit one. Decisions marked *taken by
default* are still open to change.

Semantics follow Solid 2.0. Keep `ref/SOLID_NEXT` and the Solid compiler
revision in `compiler/Cargo.toml` on the same commit. The Rust compiler
shares AST nodes with Solid, so its Oxc versions must match Solid's.
The current pin is the npm release commit for Solid 2.0.6. Before moving
to a newer release, check `S-effect-store-1`, `S-region-7`, `S-store-7`
and the runtime teardown and duplicate-key tests. Use Solid’s public
`snapshot` for store identity and read fields through the proxy for tracking.
An effect’s `onSettled` teardown registration consumes a hydration ID, so
keep the matching server registration when changing its lifecycle.

An open question in Solid's
`packages/signals/docs/RULES-FUNDAMENTALS.md` is open here too. Where this
spec diverges from Solid, the divergence is recorded as a `DV-n` in
`spec/05-holds.md` or `spec/10-server.md`.

## Local verification rounds

**For compiler stress tests**, use an isolated environment with enforced memory
and time limits for the entire process tree. A timeout on a wrapper such as
`time` can leave the compiler running after the wrapper exits. Stop the run if
monitoring fails or a limit is reached, and confirm all descendants have exited
before starting another case. This also applies to generated inputs run through
Cargo or Node and to comparisons with older compiler builds.
In particular, `compiler/tests/check_cost.rs` measures elapsed time after the
checker exits. Its assertions cannot interrupt a runaway check. Use
`node scripts/verify.mjs targeted --plan` to inspect the selected jobs before
running them.

After setup, run these from the repository root with Node 24+ and a POSIX shell.
Use the same commands for agent and maintainer checks.

```sh
node scripts/verify.mjs fast               # edit loop
node scripts/verify.mjs targeted --plan    # show the selected commands without running them
node scripts/verify.mjs targeted           # check changes since the last green targeted or full run
node scripts/verify.mjs full               # repeat the complete local regression round
node --test scripts/verify.test.mjs        # selection and invalidation controls
```

* **Fast** builds the release CLI through Cargo and runs the reference type check,
  focused controls and crate comparison. It runs even on an unchanged tree and
  never marks work verified for another mode.
* **Targeted** always includes fast. Scenario, reference, example and spec changes
  add the interpreter, oracle, compiled and rejection controls, crate modes,
  types, signatures, equiv, props, soundness and bounds. Compiler changes also
  select Cargo, package, safety, roundtrip, runtime, browser and CLI checks.
  Runtime, library, guide and reference runtime changes select the package and
  runtime controls. Tooling, shop and README changes select the editor, CLI,
  overlay, generator refresh, split and static controls. Edits to the watch
  implementation or CLI include watch. Edits to a language suite include that
  suite. Benchmark changes select the strict scorecard and Chromium composition.
  Port edits select that port and its pair where one consumes the other's build.
  Shared port changes select all six. Runner and workflow changes select broadly.
  The first run treats every input as changed and can take several minutes.
  Run an individual test directly for a narrower investigation.
* **Full** ignores prior results. It runs the reference and crate comparisons
  including generated nodes, type words, literal cuts, extended seeds and
  handlers, release Rust tests including installed types, the complete language
  server npm suite plus native LSP, package contracts, safety and roundtrip,
  runtime and browser checks including all four edits runs, strict benchmark,
  six port suites, Chromium composition and bounds. This covers the historical
  callback regression round plus newer controls. The separate example, grammar,
  platform, non-Chromium and release checks below and in CI still apply.

Use `sh scripts/setup.sh` below first. For the six ports, install their locked
dependencies as described in their READMEs. In a prepared checkout there is
no need to run the old evaluation build scripts or build ports separately.
Each port test builds its own package once. Query precedes Router and Solid
Primitives precedes Kobalte. Keep pinned Solid alongside the checkout. A link
to a distant tree can make TypeScript recursively watch a large ancestor.

The runner bounds concurrent groups with `RX_VERIFY_JOBS` (default 4, range
1–8) and runs composition and timing bounds alone. See
`compiler/target/verify/<group>.log` for commands and output. Only one round
may use the checkout at once. If interrupted, check the PID in
`compiler/target/verify/running` and any surviving children before removing
a stale lock.

The targeted checkpoint hashes worktree contents and paths, including untracked
sources and deletions in the project directories listed in `inputs()`. It
ignores historical evaluations, generated output and installed dependencies.
A failed round or a detected source change during the run leaves the previous
checkpoint intact. No test results are cached. After replacing dependencies or
toolchains, run full or remove `compiler/target/verify/inputs.json` to force
broad selection. A green targeted run only covers the commands it lists.

## Type checking with tsrs 7.1

Install the dependencies in `ref`, `runtime` and `tooling/rx-language-server`
with npm. Library workspaces need `npm install -D -E tsrs@7.1.0` for
`rxc build --lib`. The command uses the native SDK to emit declarations
and check the published package from both consumer views.

The editor and `rx-tsc` share the native [tsrs 7.1.0 mapper protocol](https://github.com/oxc-project/tsrs/blob/v7.1.0/docs/LSP.md).
Use the schema in the installed `tsrs/schemas/contentmapper.schema.json` for
the wire format. The CLI uses the synchronous SDK for project discovery,
watch rebuilds, declaration drafting, verification and static proofs. Only
the projection session sees virtual declarations and `rx-projection`. A
separate session checks real assignments and split-package host imports.

From the repository root, set `PROJECT` to a consumer directory.

```sh
export RXC="$PWD/compiler/target/release/rxc"
node tooling/rx-language-server/test/tsrs.js
RX_TSRS_TRACE=1 node tooling/rx-language-server/bin/tsc.js --pretty false -p "$PROJECT"
node tooling/rx-language-server/bin/tsc.js --watch -p "$PROJECT"
```

The wrapper accepts `--rx-strict`, `--rx-static` and the original
`--rx-tsrs` alias. Missing or incompatible native tools fail the check.
`node scripts/tsrs-probe.cjs /absolute/path/to/tsrs` compares standalone
mapper diagnostics with the complete gate. The probe includes the two
cases that require the wrapper, a dishonest host declaration and a
JavaScript package whose only types come from a virtual declaration.

## Running the suite

Solid is built from its `main` branch at the pinned commit (needs Node 22+,
pnpm, a Rust toolchain and the network). `scripts/setup.sh` does every step
from a fresh clone: Solid beside this repository (`../solid-next`), `ref/`'s
links to it, the crate (its Node-API binding, `rxc` and the WebAssembly build the language server reads), the runtime, the
language server, and Playwright's Chromium for the browser suites.

```sh
sh scripts/setup.sh            # or, for ref/ alone: sh ref/scripts/solid-next.sh && (cd ref && npm install)
cd ref
npm test                       # interpreter over every scenario
npm run oracle                 # the same scenarios lowered onto Solid
npm run compiled               # compiled modules
npm run ssr                    # streamed SSR + hydration in Chromium
npm run types                  # TSX projection checked by TypeScript
npm run crate                  # the Rust crate against ref/ (also --spa, --whole-program, --lower, --project, --signatures)
node signatures.ts             # what each row of a .d.rx signature is read as, and how a broken one is refused
npm run equiv                  # equivalent rewrites and near-neighbours: the same verdict from the crate and ref/
npm run props                  # seeded rewrites + regression seeds over both checkers (PROPS_SEED, PROPS_CASES)
npm run handlers               # seeded handlers, the verdict JavaScript's when they run (--seed, --cases, --modules)
npm run soundness              # programs reviews got past a checker, and their safe neighbours
npm run bounds                 # signature size/time bounds and canonical signatures (spec/14-analysis.md §9.5)
```

The crate, the plugin, the runtime and the tooling, from the repository's root:

```sh
(cd compiler && cargo test --release)
for t in vite kobalte formisch ssr-router start vite-types vite-gate ssr-held ssr-host-state ssr-text drafts confined followup runtime-abi edits edits-schedules edits-vite; do node compiler/test/$t.mjs; done
# with a Solid plugin that has context.resolve and Frontend.buildStart (compiler/README.md):
for t in vite-hosts vite-watch; do SOLID_VITE_PLUGIN=<checkout> node compiler/test/$t.mjs; done
(cd tooling/tree-sitter-rx && pnpm install && pnpm run generate && pnpm test && pnpm run parse:repo)   # a new form in .rx or .d.rx needs its grammar
(cd runtime && node test.mjs)
(cd tooling/rx-language-server && npm test)
node bench/run.mjs --check     # the representative tasks (bench/README.md): real libraries, good programs and one-line mistakes
```

`ref/README.md` describes each runner. Please run the suite before opening a
pull request and note any scenario whose result changed.

## Issues

Bug reports and questions are welcome as GitHub issues. For a semantics
question, a small `.rx` program and the frames you expected is the most
useful form.
