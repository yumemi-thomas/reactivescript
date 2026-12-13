# ref — reference interpreter

TypeScript. Runs programs in the abstract syntax of `spec/02-core.md §1` and
produces frame sequences; `scenarios/*.md` are its test cases (parsed from the
Program and Frames sections).

Why TypeScript and not OCaml: it runs in the playground later, and it can
import `@solidjs/signals` to diff the interpreter against the real runtime on
the same scenario.

Solid comes from its `main` branch, built from source at the commit in
`ref/SOLID_NEXT`: `sh ref/scripts/solid-next.sh` checks it out beside this
repository (`../solid-next`), builds `@solidjs/signals`, `solid-js`,
`@solidjs/web`, `@solidjs/universal` and the native `@solidjs/compiler`
(pnpm and a Rust toolchain), and `ref/package.json` links them
(`--latest` moves the pin to `main`'s HEAD, or to another branch's with
`SOLID_BRANCH=<branch>`). Views are JSX that
`@solidjs/compiler` lowers (`compile/jsx.ts`): `universal` over a string-tree
renderer for the compiled runner, `ssr` and `dom` (hydratable) for the server
runner.

Five runners over the same scenarios (`cd ref && npm install` once):

| runner | what it runs | command |
| --- | --- | --- |
| interpreter | `src/runtime.ts`, the spec's own semantics | `node --experimental-strip-types ref/run.ts` |
| oracle | `oracle/lower.ts`, the program lowered onto Solid by interpretation | `npm --prefix ref run oracle` |
| compiled | `compile/emit.ts`, the program compiled to a JS module whose views Solid's compiler lowers onto a string tree | `npm --prefix ref run compiled` |
| server | the same compiled modules over `compile/rt-server.ts` (Solid's server build), streamed to Chromium and hydrated there over `compile/rt-web.ts` (spec/10) | `npm --prefix ref run ssr` |
| types | each program projected to TSX (`types/project.ts`) and checked by TypeScript with Solid's JSX types; `-- types: CODE` refusals (spec/13) | `npm --prefix ref run types` |

Checker: `ref/src/check.ts` (spec/08) runs before the interpreter; a
program with any diagnostic does not run. `node --experimental-strip-types
ref/check.ts [--signature] [--whole-program] file.rx…` prints diagnostics for files and the
`.rx` modules they import (spec/09), and with `--signature` each module's
signature as `.d.rx` text — the text an importer is checked against when
the module's `.rx` is not there (MO-9, `src/signature.ts`). With
`--whole-program` the modules loaded are checked as the whole program: a
kept `peek` of a prop or a provision is decided by every application and
provision in them (E-5a, `-- whole-program` and `-- accept: whole-program`
in a scenario). A plain `-- accept` block is a program the checker accepts
per module: the other side of a rejected variant, so a check that grows too
strict is caught on both sides.

Resolved model (spec/11 CP-6): `src/model.ts`, filled by the checker's walk.
`node --experimental-strip-types ref/model.ts file.rx…` prints, per module, its
regions, symbols and computations, each computation with its reads (tracked,
snapshot, pre), writes and calls.

The Rust crate (`compiler/`, spec/11 CP-7) is diffed against this directory by
`npm --prefix ref run crate` (`crate.ts`): every program in `scenarios/` and
`examples/` is loaded, parsed, checked, its signatures printed and its model
built by both, and the two must agree exactly. Needs cargo; not Solid. With
`-- --lower`, both also lower every accepted program through Solid's compiler
for each target and must write the same JavaScript (needs cargo and Solid at
SOLID_NEXT); with `RX_CRATE=1`, `npm run compiled` and `npm run ssr` run the
scenarios on the crate's lowering (`compile/lowered.ts`). The plain run also
checks the crate's spans (CP-8b). With `-- --project`, both project every
accepted program to TSX (`types/project.ts`) and must write the same program
(the syntax tree oxc reads from each, positions, quoting, a printer's
parentheses and JSX layout set aside: the crate prints an oxc tree; the other
files the same text), and each of the crate's mappings onto `.rx` must join the
same text (CP-8c);
`RX_CRATE=1 npm run types` checks the types scenarios on the crate's
projection.

Where a diagnostic is placed (spec/99 *Where a diagnostic is*): the plain run
compares each diagnostic's line, column and end (`col`, `end`) on both sides;
`node --experimental-strip-types ref/anchors/run.ts` holds ref/ to
`anchors/cases.json`, one program per code with the text its anchor covers
(`--write` records it again from the scenarios), and `compiler/tests/positions.rs`
holds the crate to the same file.

Spellings (02 W-1a, C-3, C-3b): `node --experimental-strip-types ref/spellings.ts`
writes one mistake through many forms of JavaScript — a row of a source changed
in place (65 ways to come by a row × 18 ways to hand a value on), an effect's
run writing what its compute half reads (14 ways to hold a function × 46 ways to
run one), a row put under a second path of the state — and has both checkers
refuse each program with the same words on the same line; beside each family the
same forms around what is the program's own (a copy all the way down, a write of
what the effect does not read, a callback a declaration says runs later), which
both must accept. A program neither can read as the language is counted apart.
Its positive control is the checker before the rules were default-deny:
`SPELLINGS_CHECK=<that check.ts> … ref/spellings.ts --ref-only` fails, naming
each hole (at 92911b63: 1741 of 3413). The measure of the other side — no
correct program newly refused — is `ref/census.ts`: what the reference checker
says of every program of the scenarios and the examples (`--bench <workspace>`:
and of the benchmark's), written as a record that two trees are compared by
(`--write before.json`, then `--diff before.json after.json`).

Phases:
1. core: sources, equations, `pre`, `peek`, effects, instants (02-core §4)
2. regions: if/for as scoped sub-programs with disposal (03)
3. holds: the two-version store, probes, lanes, boundaries (05) — diff against
   Solid's own `SCENARIOS.md`

Runtime diffing against the real Solid 2.0 is `ref/oracle/` (see its README):
the same scenarios lowered onto `solid-js` + `@solidjs/universal`; divergences
are recorded per scenario and listed in `spec/05-holds.md §Divergences`.

Status (2026-10-26): every scenario in `scenarios/` passes the interpreter
(`node --experimental-strip-types ref/run.ts [filter]`), including a port of
every scenario of Solid's `SCENARIOS.md` (S-solid-*) and the example apps
(S-app-*, S-ai-*, S-ai2-*); the oracle, compiled, server and types runners
pass them too, with the divergences each scenario records (Solid bugs,
`spec/05-holds.md §Divergences`). For a program with modules, the
interpreter's runner also checks each module against its imports' printed
`.d.rx` in place of their bodies (09 MO-9). What is not in `ref/` yet is
named where the spec states the rule ("not in `ref/`", "not lowered yet").

Runs (handlers, apply blocks, action bodies) are frame stacks: a
statement-level `await` (with or without a `catch`, 06 AC-1) suspends the run; `try`/`catch`/`finally`/`throw`
unwind the stack (AC-7), and a rejected flight is thrown at its `await`.

Scenario actions: `handler \`stmts\`` (an imperative run; may call an action,
which suspends at a statement-level `await`), `resolve x v` / `reject x e`
(land equation `x`'s flight), `resolve "key" v` (land the flight for a fetch
key — what an action body awaited, or an obsolete flight, which is inert).

Findings so far (each is now a rule): demand propagates through cut nodes
(E-3/E-8); `pre` is a delayed input (C-2); dependencies are per object
identity, per key, not per root path (ST-2); cleanups run in the observe
phase (O-2); E-10 is a call-site diagnostic, not a body rejection; rule errors propagate, never become error values.
From the example apps (`examples/*.rx`, run as S-app-*): a pending `if`/`for`
control reader reaches boundaries like a pending read (the re-armed
`on(query)` boundary showed the table instead of its fallback); a
lane-opened row set attaches now like a lane-opened branch (D-27 for rows);
functional writes apply to guesses too (W-6); and a real bug — the lane
re-settle marked nodes dirty without telling their subscribers, so a later
landing never reached a reader two edges away (signup: `latest` through a
prop into an `if`).
From 06: a second proposal for a held slot joins its hold (D-8, S-solid-34);
a held lane keeps its change staged (S-solid-33 — the landing stays
uncommitted while `related` is pending); a corrected guess freezes its
readers without holding the change (else the lane holds itself forever);
the body's end corrects against the *settled* truth, at the instant, not
at the statement (S-solid-32: `name := n` after the `await` is the truth
the correction must see); `latest x` answers a standing guess (H-11
corrected against S-solid-33/34); on-screen probes in a held lane keep what
they showed (D-25) — Solid's probe columns are untracked reads.
