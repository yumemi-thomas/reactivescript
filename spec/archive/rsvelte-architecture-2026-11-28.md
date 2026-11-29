# Ideas from rsvelte, measured (2026-11-28)

Five ideas from [rsvelte](https://github.com/baseballyama/rsvelte) (a Rust toolchain for Svelte 5), each measured on this
repository and decided: take, adapt or reject. Nothing here is implemented; the spikes are in
[`rsvelte-2026-11-28/`](rsvelte-2026-11-28/) and are wired into nothing. Out of scope, decided before: freezing `ref/`'s
checker (CP-5 stays), rsvelte's kernel, artifact database and scheduler, its allocation and instruction gate, and a plugin
interface (08 CN-8).

**What was measured on.** Tree `85ca84125fc0cb5d38c17520acf85279676ef19f` (fork `claude/magical-bell-pfhb1w`, clean but for
`compiler/package-lock.json`, which `npm install` rewrote and which was not used). Solid `solid-js 2.0.4 (next @ caba92a)`,
Kobalte at `9c237a0`, both the builds of `rx-pin3.noindex`, read only. tsrs `7.1.0-beta.tsrs5` (TypeScript 7.1 beta,
`microsoft/TypeScript@3e9236361fa9`), TypeScript `6.0.3` (the language server's, for hover), native TypeScript
`7.1.0-dev.20261102.1` (rsvelte's pin, installed exactly; `7.1.0-beta` and `7.1.0-dev.20261128.1` exist and were not
run). rsvelte at `88df103a7c82` (2026-11-27). Node 26.13.0, rustc 1.99.1, macOS arm64, 14 cores, 48 GB. Every result
below was written to a file and read whole.

| # | idea | decision | in one line |
|---|---|---|---|
| 4 | measuring rules for agents | **take** | a *Measuring* section in CONTRIBUTING.md (draft below, not committed) |
| 3 | structure checks | **adapt** | a layering and size test as a ratchet over today's 9 upward edges and 4 large files; no 600-line limit |
| 1 | a TypeScript 7.1 content mapper | **adapt** | serve the crate's projection to **tsrs** (the pinned checker), not to Microsoft's TS 7 dev builds; 97/97 errors agree, ~6x faster end to end |
| 2 | the projection built as a tree | **reject for now** | no mapping bug found in 82 commits, 61 issues and 2,622 parity programs; the risk that exists (names found by text search) is fixed more cheaply |
| 5 | a formatter | **later** | the parser keeps no comments; oxc's formatter is not on crates.io |
| 6 | one position type (byte spans, lines computed when printing) | **adapt** | 0 of 172,544 stored lines disagree with their span; drop them from the crate's typed AST (2 to 3 days), keep `line` as computed output in the JSON AST and `--json`; fix the BOM and lone-CR bugs the probes found first |

---

## 4. Measuring rules (take)

rsvelte's `AGENTS.md` has a *Measuring* section of four lines. This repository already holds the benchmark to one of them
(`bench/measure.test.mjs`: what could not be measured is a failure and not a zero) but writes none of them down for people
or agents.

**Where.** In `CONTRIBUTING.md`, as a section after *How claims are made*: the rules are about claims, and that section is
where claims are ruled. Plus a `CLAUDE.md` of three lines that points to it, because an agent loads `CLAUDE.md` by itself
and does not load `CONTRIBUTING.md`; the rules are written once, in `CONTRIBUTING.md`. (No `AGENTS.md`: nothing here reads
one.)

**Draft (not committed, for approval).**

```markdown
## Measuring

A claim that something was measured holds only with what it was measured on. This applies to a person and to an agent
alike, in a commit message, a PR, an issue, a `spec/archive/` record, a scorecard row and a PREREG file.

- **Name the tree.** Give `git rev-parse HEAD` (not a branch name), the Solid pin it ran on (`ref/SOLID_NEXT`, as
  `ref/solid-version.ts` prints it: `solid-js <version> (next @ <pin>)`), the checker (`rx-tsc --version`: tsrs and the
  TypeScript it is), and for anything run against a library, the install it ran on (`bench/package-lock.json`'s hash, or
  the task's own lock). A result from a dirty tree says so, with `git status --short`.
- **Count what was measured.** Say how many units the number is over, in the runner's own unit: scenarios for `npm test`
  and `npm run oracle`, programs for `npm run crate` and each of its modes (`--spa`, `--whole-program`, `--lower`,
  `--project`, `--text`), tasks and probes for `bench/run.mjs` (the scorecard's counts, `good 68/72` and so on), modules for
  the coverage suite, repros for `ref/oracle/repros`, runs per arm for an `eval/` round. "Passes" with no count is not a
  result: a filter that matched nothing passes too.
- **"Nothing found" needs a positive control.** Before reporting that a check finds no defect (no parity difference, no
  misplaced error, no word contradicted, no leak), show that it can find one: plant the defect (a wrong mapping offset, a
  diagnostic dropped from one checker, a scenario's expected frame changed), run the same command, see it fail with the
  defect named, remove the plant, and run it again. Say which plant you used. A control that cannot fail is not one.
- **Write `UNMEASURED` when nothing was measured.** If a step was skipped, timed out, crashed, was cached
  (`RX_NO_CACHE=1` was not set, `scripts/quick` kept a result) or could not run on this machine (no Chromium, no tsrs
  binary for the platform), write `UNMEASURED` and why, never a zero or a pass. `bench/measure.test.mjs` already holds the
  benchmark to this: what could not be measured is a failure and not a zero.
- **Read results from a file, whole.** Never read a result through `| tail`, `| head`, `2>/dev/null` or `|| echo 0`: they
  cut off the line that failed, hide the error that explains it, or turn a crash into a number. Write the output to a file
  (`node bench/run.mjs --check --strict > out.txt 2>&1; echo "exit $?" >> out.txt`) and read the file, including its exit
  status.
- **A reproduction is not a cause.** A behaviour reproduced (an oracle repro that fails, a bench probe that moves) says
  what happens, not why. Mark a cause you have not shown as a guess.
- **Timing.** Times are taken with nothing else heavy running (`node scripts/heavy.mjs <name> --exclusive -- …`), with the
  release builds (not `scripts/quick`'s `checks` profile: see *Faster runs*), cold and warm reported apart, as medians of
  at least three runs, wall and CPU both.

Which runner settles which claim:

| claim | run | the count to give |
|---|---|---|
| a semantics change | `npm test`, `npm run oracle`, `npm run compiled`, `npm run ssr` in `ref/` | scenarios run, passed, changed |
| the crate agrees with `ref/` | `npm run crate` and the mode the change touches (`--project` for the projection, `--lower` for emit, `--text` for spans) | programs compared, differences |
| the benchmark moved, or did not | `node bench/run.mjs --check --strict` (with `RX_NO_CACHE=1` before a push) | the scorecard's columns, before and after |
| a Solid behaviour | the repro under `ref/oracle/repros/` at the pin | the repro, its arguments, and what it printed |
| an AI-written-code result | the round's `eval/PREREG-*.md`, fixed before the first run | the runs per arm, as the PREREG says |
| everything before a push | `scripts/ci` (nothing cached) | its summary, and every step it skipped |
```

The `CLAUDE.md` (also a draft): `Read CONTRIBUTING.md before making any claim: its *How claims are made* and *Measuring*
sections are the rules for what counts as a result here, for agents as for people.`

**Cost.** One commit of text. **Risk.** None to code; the rule about `| tail` makes logs larger to read.

**Evidence that it matters here.** Item 2 below: the parity check that says "all holding" passed with a planted defect
(plant B) that moved a bench error to another line. A "nothing found" without a positive control would have read as a
clean bill.

---

## 3. Structure checks (adapt)

**rsvelte's version** (`tools/structure`): every source file at most 600 lines unless `limits.json` lists it with a reason
(an exception that fits again must be removed); the crate graph by kind; the kernel's modules as numbered layers in
`lib.rs`, each using only earlier ones (`crate::x` and `super::x` uses, comments dropped, one path per `use crate::`);
tests in `x/tests.rs`. Its own tests plant an upward, a sideways and a grouped use and check each is refused.

**The layering the spec implies** for `compiler/src/` (lowest first; a module uses only lower ranks; one rank is
siblings):

| rank | modules | from |
|---|---|---|
| 0 | `ast` | 02 §1 |
| 1 | `names`, `content` | CP-4, SV-7d |
| 2 | `parse` | 07 |
| 3 | `spans` | CP-8 (what parse's spans promise) |
| 4 | `signature` | MO-3, MO-9 |
| 5 | `modules` | 09 |
| 6 | `model` | CP-6 (data only) |
| 7 | `awaits`, `infer` | R-1, AC-1b…e (analyses the checker runs) |
| 8 | `check` | 08 (fills `model`) |
| 9 | `devkeys` | DEV-2 |
| 10 | `js` | CP-1a |
| 11 | `oxc` | CP-1c |
| 12 | `emit`, `project` | CP-1, TY-1 (the two back ends) |
| 13 | `app` | CP-4b |
| 14 | `serve` | CP-8e |
| 15 | `node`, `wasm`, `main` | entry points |

**Measured** (`rsvelte-2026-11-28/layers.mjs`, a standalone Node script; 22 files, 21 modules): 74 production edges with
338 uses, and 14 edges with 74 uses inside `#[cfg(test)]` modules. **9 production edges (34 uses) go up**:

| edge | uses | what |
|---|---|---|
| `ast → check` | 11 | the tree walker (`check::Node`, `check::children`) lives in check.rs |
| `infer → check` | 15 | the same walker, `check::show`, `check::free_names` |
| `awaits → check` | 1 | the same walker |
| `modules → check` | 1 | the `Diagnostic` type |
| `check → emit` | 1 | `emit::uses_now` |
| `parse → spans` | 2 | `spans::Lines`, a line counter |
| `parse → signature` | 1 | `signature::content_shape_of` |
| `signature → modules` | 1 | `modules::alias_head` |
| `app → serve` | 2 | `serve::parse_error_in`, `parse_message` |

With them, **13 of the 21 modules are one strongly connected component** (`ast awaits check devkeys emit infer js modules
names oxc parse signature spans`): nothing below `app` can be built or tested without the rest. Test modules add four
upward edges (`modules → check` 14, `parse → project` 11, `awaits → emit` 1, `modules → emit` 1), which are integration
tests placed in a lower module.

Two findings the brief did not ask for. **CP-6's model has no reader**: `emit.rs` and `project.rs` use nothing of
`model` (0 uses); `check` fills it and `main` prints it (`rxc model`, `conform`). The lowering instead reads the checker's
own `check::Plans`, `scope_facts`, `children`, `lit_key` and `unwrap_server` (8 uses). And **the AST is turned into JSON to
be analysed** (rsvelte's P5): 26 calls of `to_json()` / `decls_json()` in the production code of check.rs (6), emit.rs (12),
modules.rs (6) and project.rs (2), with 24 functions there taking a `serde_json::Value` (`check::scope_facts` among them).

**File sizes** (lines; the brief's 8.8k and 4k are stale):

| file | lines | of which inline tests | bytes | its `ref/` twin |
|---|---|---|---|---|
| check.rs | 14,467 | 1,225 | 778,156 | check.ts 4,640 lines, 437,087 bytes |
| parse.rs | 5,369 | 382 | 236,109 | parse.ts 1,662 / 137,098 |
| modules.rs | 3,145 | 700 | | modules.ts 1,052 |
| emit.rs | 3,098 | 0 | 167,286 | emit.ts 939 / 91,480 |
| project.rs | 1,755 | 29 | 91,574 | project.ts 511 / 46,598 |

Four files are over 2,000 lines; at rsvelte's 600, eight would be (ast 1,172, infer 1,054, signature 945 too).

**Positive controls** (all in memory, nothing written): a planted `use crate::emit::Target;` in names.rs is refused
(`names -> emit (1 uses, up: rank 1 uses rank 12)`); a grouped `use crate::project::{PRELUDE, x::Y};` in emit.rs is refused
as sideways; a 2,100-line `big.rs` is refused for its size and for being in no layer; a comment `// see crate::check::Node`
is not counted. (A first control, `oxc → check`, was mine wrong: that use goes down, and the script rightly accepted it.)

**Decision: adapt.** Take the layering test and the size test as **ratchets**: the 9 upward edges are listed with what
each is (as above) and may only be removed; a new upward edge, a new module outside the layers, or a file that grows past
its recorded size fails. Reject rsvelte's 600-line limit for now: the crate's files are twins of `ref/`'s (CP-5), and
splitting one side alone makes the pair harder to diff by eye. Do not take its `tests.rs` rule yet (7 files hold inline
tests; moving them is churn with no defect behind it).

**Cost.** Committing the script as `scripts/structure.mjs` with a CI step: half a day (it runs in well under a second).
Removing the 9 edges: about 2 days — the walker (`Node`, `children`, 27 uses) to `ast.rs` or a `walk.rs` at rank 0, the
`Diagnostic` type to its own module, and five single uses moved — but it touches check.rs and parse.rs, so it waits for the
bug-fix agent; `npm run crate` (default mode) is its guard. Splitting check.rs: 3 to 5 days, better done with check.ts in
the same cut. Giving CP-6's model a reader (emit through `model` instead of `check::Plans`): not estimated; it is CP-6's own
stated aim and a decision of its own.

**Risks.** The use graph is read with regular expressions, as rsvelte's is: a path built by a macro, or `use super::*` in a
nested module, is not seen (none today: every module of `compiler/src` is top level). The ratchet makes today's cycle
legal until someone removes it.

---

## 1. Type checking through a TypeScript 7.1 content mapper (adapt)

**The premise has moved.** The brief says type checking uses TypeScript 6's JS API. At this tree it does not: `rx-tsc`,
the boundary check (TY-6), rx-declare's check of a draft and the editor's type errors are tsrs `7.1.0-beta.tsrs5`
(`tooling/rx-language-server/src/checker.js`, CONTRIBUTING *The checker*: "tsrs … and nothing else"); TypeScript 6.0.3
stays for hover, completion and rx-declare's reading of a library's types. A content mapper was prototyped on
2026-11-24 and not taken ([`ts7-tsrs-2026-11-24.md`](ts7-tsrs-2026-11-24.md), *Content mappers*), first of all because
"a mapper's spans may not overlap, and the crate's do (a name within an expression, one expression twice)". Issue
solidjs/reactivescript#82 (open) asks for one. So the comparison below is three arms: **rx-tsc** as the benchmark runs it
(tsrs through its API, the projection served from an overlay, placed through Volar's source map), **native TS 7.1** with
rsvelte's content mapper, and **tsrs's command line** with the same mapper.

**How the spike works** (`rsvelte-2026-11-28/`): `build.cjs` asks the language server's own `analysis` (the call rx-tsc
makes) for each `.rx`, and writes rsvelte's store: `{files: {path: {source, text, extension: ".tsx", mappings}}}`, tuples
`[virtualStart, virtualLength, originalStart, originalLength, kind]` in UTF-8 bytes; the crate's mappings are kind 0
(verbatim; every one has the same text on both sides, checked), its ranges kind 1 (atom). The pinned TS 7 sorts segments by
virtual start and allows one original span copied twice (the 2026-11-24 objection's second half is gone); virtual
segments still may not nest, and **9,616 of the 9,631 ranges nest a finer segment** — so the builder flattens them: an atom
keeps only the gaps no finer segment covers, each gap mapped to the atom's whole original range (10,674 pieces). The files
rx-tsc serves from its overlay and not from disk are written into the unit (13 `.d.rx.ts` shims were; the two other kinds
were never needed: see *UNMEASURED*). The mapper is rsvelte's own binary (`rsvelte-typescript-content-mapper`, built from
its tree), named in a generated `tsconfig.ts7.json` with `--runExternalCode`. `run.mjs` runs each arm once cold and three
times warm under `/usr/bin/time -l`.

**Units: 121** — every task of the benchmark without a `prepare` step (31 of 37; `file-routes`, `router-provider`,
`router-rx-routes`, `rx-package`, `start-mode`, `start-route` need a `vite build` first and were not run) and
`examples/shop` (4 modules): 32 good programs, 86 `types` probes and 3 `bad` variants refused by TypeScript (`ts`), each a
copy of the staged task with its edit applied.

**Agreement.**

| | rx-tsc | native TS 7.1 + mapper | tsrs CLI + mapper |
|---|---|---|---|
| errors | 97 | 97 | 97 |
| same file, line, column, code and message as rx-tsc | | 78 | 78 |
| same file, line, code and message, another column | | 19 | 19 |
| only in one arm | | 0 | 0 |
| units whose errors have the same file, line and code in all three arms | | 121 / 121 | 121 / 121 |
| an answer that varied between the 4 runs of an arm | 0 | 0 | 0 |

**Why 19 move, and where.** All 19 are on the same line, between 1 and 25 columns *earlier* under the mapper, identically
in both mapper arms (so it is the mapping, not the checker). rx-tsc lands on the sub-expression TypeScript names; the
mapper lands on the enclosing expression. Example (`wardic-values`, `types0`): `createTransform(props.progress, …)` is
projected as `createTransform(() => (props.progress), …)`; TypeScript's error is on the wrapper `(() => (props.progress))`,
for which the crate writes no range of its own, so the atom that covers it is the whole call (column 13); Volar maps a
position inside a range linearly from its start, which happens to land on `props.progress` (column 29). The fix is the
crate's: a range for each piece of text it writes around a sub-expression. The benchmark's *types* column reads errors by
line (`onEdit`), so its verdicts would not move on these units.

**Speed** (warm = median of 3 runs after a first; sums over the 121 units):

| arm | warm wall | warm CPU | first run, wall | median per unit | median peak RSS |
|---|---|---|---|---|---|
| rx-tsc | 19.25 s | 24.23 s | 19.61 s | 0.13 s | 79 MB |
| native TS 7.1 + mapper | 6.50 s | 16.99 s | 6.52 s | 0.03 s | 65 MB |
| tsrs CLI + mapper | 2.56 s | 6.61 s | 2.49 s | 0.01 s | 45 MB |
| the store, by the spike (Node + the crate's WebAssembly) | 5.08 s | 4.87 s | | 0.04 s | |
| `rxc project` natively (32 good programs, 4 runs) | 0.165 s | | 0.168 s | 0.005 s | |

The mapper arms do not include making the store. With the store made by the crate natively (as `rxc project` makes the
same projection in ~5 ms), tsrs with a mapper would be about 2.6 + 0.6 = 3.2 s against rx-tsc's 19.3 s, **about 6x**
(the per-unit ratio of the two checks alone has a median of 11x); native TS 7.1, about 2.7x. This is an upper bound:
rx-tsc's time also holds the crate's own report and the TY-6 boundary checks, which the mapper arms do not do; their share
is UNMEASURED. "Cold" is the first process of an arm on a unit, with the operating system's file cache warm from the
arms before; a cold disk (after `purge`) is UNMEASURED. rx-tsc's CPU may leave out its tsrs child if that process is not
reaped by Node (UNMEASURED; its wall time is right).

**Positive controls.** A missing store makes the native checker say `TS18069: The content mapper 'rx-mapper' failed to
transform this file` (the first smoke run, a path bug of mine), so a broken mapper is not silent. The comparison finds
differences when there are some (the 19). Every probe that rx-tsc refuses is refused by both mapper arms (95 errors in
variants; every one of the 89 variants has at least one), so a check that ran nothing would show. The 2 errors of a good program are `examples/shop`'s (`Cannot find module './api'`: the spike copies the example without its `api.d.ts`), the same in all three arms.

**Answers.**

- *Does it agree?* On these 121 units, in verdict and in code and message, always; in place, on the line always and on the
  column 78 times in 97. Where it differs, the mapper is coarser, and the cause is in the crate's ranges.
- *How much faster?* The check itself 7.5x (tsrs) or 3x (native TS 7.1) in wall time over rx-tsc; end to end, with a
  native store, about 6x and 2.7x, as an upper bound.
- *Could bench's types column and CI use it?* Its verdicts would be the same on these units. It cannot replace rx-tsc
  there yet: rx-tsc also runs TY-6, `--rx-strict`'s gates and the host-drift check, and the `gate` and `ts` rows of `bad`
  read its output. As a second, cross-checking job in CI, yes, once the store is the crate's.
- *What does the editor do meanwhile?* Stay on Volar (TypeScript 6 for hover, tsrs for errors), as today. tsrs's language
  server takes content mappers (#82 cites its notes); a `.rx` editor on it was not run here: UNMEASURED.

**Decision: adapt.** Take the content mapper, **served to tsrs** — the checker CONTRIBUTING pins — and not to Microsoft's
TS 7 dev builds, which would be a second checker with its own verdicts (CONTRIBUTING: "no tool asks another TypeScript for
a verdict"). Native TS 7.1 is a target to keep working for users (#82), checked from time to time, not a checker of ours.
The order: (1) the crate writes ranges for the text it wraps around a sub-expression (the 19); (2) the crate emits the
mapper's tuples itself, flattened, from `rxc serve` or a `rxc map` mode — no Node in the path — with its own diagnostics in
`transform`'s `diagnostics`; (3) a CI job that runs `tsrs -p … --runExternalCode` over the benchmark beside rx-tsc and
fails on any difference of file, line, code or message; (4) only then ask whether rx-tsc's TypeScript pass is replaced.

**Cost.** (1) 1 to 2 days in project.rs and project.ts (parity `--project` guards it). (2) 2 to 3 days: the flattening is
40 lines (`build.cjs`), the protocol 150 (rsvelte's `lib.rs`), plus writing the overlay's files where a plain checker can
read them. (3) 1 day. Not counted: the editor.

**Risks.**
- *Dev builds.* `7.1.0-dev.20261102.1` is a nightly; `next` moves daily (it is `7.1.0-dev.20261128.1` today) and
  `7.1.0-beta` is out. Pinning tsrs avoids this for our own checks.
- *Protocol.* The tuple has five fields; `SpanMapKind` already has a third kind (`Alias`, 2) that the spike did not use;
  the protocol carries no *features* per segment, so an atom may answer a hover or a rename where Volar's `COARSE`
  mappings allow only errors (UNMEASURED). Native TS stops using a mapper after five failed transforms.
- *`--runExternalCode`.* The checker runs the executable a package in `node_modules` names, when the tsconfig asks for it;
  every user and CI must pass the flag; tsrs's `parseConfigFile` does not take it (2026-11-24), so rx-tsc's API path
  cannot use it without tsrs changing.
- *Versions.* Two TypeScripts on one machine (tsrs, and the user's TS 7) can give different verdicts: the record of
  2026-11-24 lists one regression (A) of 7.1 beta.
- *Platforms.* Native TS 7.1 was run on darwin-arm64 only; tsrs ships macOS, Linux and Windows on x64 and arm64.
- *What a mapper cannot do.* The `.d.ts` a `.d.rx` stands for (TY-4b) and a package declared in `rx-types/` (served as
  `node_modules/@types/…`) are not `.rx` files; they must be written to disk. Neither occurred in the 121 units (every task
  commits a real `.d.ts`; no package lacked types): **UNMEASURED**.

---

## 2. The projection as a tree (reject for now)

*Done on 2026-11-29, after the positions work: [`projection-tree-2026-11-29.md`](projection-tree-2026-11-29.md) — an oxc
tree printed by oxc's codegen, parity as the same program, no verdict moved.*

**What there is.** `project.rs` builds its TSX with a small rope, `Code { s, m, r }`: text, mappings and ranges are
appended together, so an offset is right by construction, and `unverified()` checks that each mapping joins the same text
on both sides. In its production code (1,727 lines): **178 `format!`/`push_str`** (173 and 5; the brief's 144 is stale),
149 `.t(…)`, 125 `Code::of(…)`, 11 `.at(…)` and 11 `.from(span)`. `ref/types/project.ts` (511 lines) is template
strings (579 backticks, 39 `.join`). What is not a tree is where a *name* is: `Proj::find` looks for the first whole-word
occurrence of the word in the source after a cursor, within a span — rsvelte's P1 (only the parser reads source bytes) more
than its P3.

**Bugs, counted.**
- *Git:* 942 commits; 66 touch project.rs, 62 project.ts, 82 touch the projection or its placement (with the language
  server's `program.js` and `index.js`). By message (mapping, placed, position, offset, span, hover, rename, CP-8,
  column, …): 17 hits, none a fix of a misplaced error, a hover or a rename. By diff (`find`, `.at(`, `Mapping {`,
  `Range {`, `.from(sp`, `unverified`): 12 commits, all features. Across every commit body (a mapping was, misplaced,
  wrong place, hover showed, rename broke, `unverified`, CP-8b, CP-8c): no fix.
- *Issues:* yumemi-thomas/reactivescript 36 (all RFCs), solidjs/reactivescript 25: none is a misplaced error, hover or
  rename. One is about the projection: #82, the content mapper.
- *Parity now:* `crate --project` 872/872 programs, 1,370 files, **50,723 mappings, all holding**; `--project --text`
  1,750/1,750, 2,746 files, 101,434 mappings; default mode 1,718/1,718 with spans holding (CP-8). Exit 0 each.

**Positive controls, and what they show.**
- *Plant A* (a name's source offset one byte on, for `props`): `--project` fails, 557/872, exit 1, naming each file. The
  check catches a mapping whose texts differ.
- *Plant B* (each name mapped to its **last** occurrence in the span instead of the first): `--project` passes,
  **872/872, "all holding"**, with 2,177 mappings silently gone (48,546); the language server's 19 LSP tests pass; of the
  benchmark's 97 rx-tsc errors one moves to another line (`router-code-routes`, `types1`: line 24 to 22), which the
  benchmark's *types* column would catch. **The checks cannot see a mapping to the wrong occurrence of the same text.**
- *Exposure:* over the `--project` corpus `find` is called 27,558 times; **5,457 (19.8%) have more than one candidate**,
  settled by the cursor and the first match; 285 find nothing (the name is unmapped). How many pick wrongly is
  UNMEASURED: nothing knows the right occurrence.

**Decision: reject the tree rewrite for now.** No mapping bug was found in history, issues or parity, and the one risk that
the plant shows is not about printing text: it is finding names by text. Adapt instead, cheaply: (a) map a name from its
AST span where the AST has one (expressions, declarations: spans.rs already promises a leaf's span is its text), keeping
`find` only for names inside a written type, which the AST keeps as text (07 §2); (b) add a check that fails plant B —
each mapping's source offset is the span of a node with that name, or inside a written type — to `crate --project`; (c)
item 1's ranges. Revisit the tree if (b) finds wrong mappings, or when the projection must be printed by oxc for another
reason.

**What a tree does to `--project` parity.** Today the crate's TSX is project.ts's, text for text and line for line. A
projection built as `oxc_ast` and printed by oxc's codegen would differ from project.ts's templates in spacing, parentheses
and semicolons, so parity would have to compare after printing both through oxc — as `--lower` already does with
`transformSync` — and the per-line `.rx` line table (`W.lines`) would have to be rebuilt from the tree's spans. Either
project.ts moves to a tree too (two rewrites) or the reference stays text and parity becomes "the same program", not "the
same text". And written types are text in the AST: a tree projection would re-parse them with oxc, which is P3's "print
text and parse it again" in the other direction.

**Cost if taken anyway.** 1.5 to 3 weeks for project.rs, plus the twin; (a)+(b) above: 2 to 3 days.

**Risks.** (a) changes which occurrence some names map to, which is the point; `--project` must still pass, and plant B
must then fail it.

---

## 5. A formatter (later)

- **Does parse.rs keep comments and blank lines?** No. `Cursor::ws` skips `//` and `/* */` comments and white space and
  records nothing (`parse.rs` lines 166 to 183); the AST has no trivia. It keeps spans and the source, so comments could
  be recovered from the gaps between nodes, as oxc and Prettier attach them.
- **Would oxc's formatter handle the embedded JS/TSX?** Only through oxc's tree. `.rx` expressions are our own AST, not
  oxc's, and written types are text (07 §2): a formatter would convert expressions (as `js.rs`/`oxc.rs` do for the
  lowered module) and parse each type with oxc. `oxc_formatter` is not on crates.io (rsvelte uses its own oxc fork,
  rev `01d259b8`), and our oxc is pinned at 0.144 to Solid's compiler (CP-1c).
- **One canonical style?** Yes, it could be: the language is new and has no style to keep; gofmt's way (one style, no
  options) fits.
- **When?** When the grammar stops changing week to week (942 commits in about five weeks, many of them new forms), when
  the parser keeps trivia (parse.rs, the bug-fix agent's file today), and when people, not only agents, write `.rx` by
  hand. Cost then: trivia in the parser, 2 to 4 days; a printer, 1 to 2 weeks.

---

## 6. One position type (adapt)

**rsvelte's rule P4**: a position is a UTF-8 byte span, everywhere; a line and a column are computed only when something
is printed. Here every declaration of `compiler/src/ast.rs` carries both `line: usize` and `span: Span`, statements and
markup items carry a line beside their span, `check.rs` has its own `line: i64` fields, `spans.rs` checks in part that
the two agree, and `ref/src` serialises the same AST (with lines and no spans).

**What was measured on.** Tree `e3a1f5a40f8a758686641c3dccecc1cb59aa1b74` (branch `rx-arch`: this note on fork
`claude/magical-bell-pfhb1w` at `e72563720f1d`, after the bug-fix agent landed; clean, `compiler/package-lock.json`'s
`npm install` rewrite stashed and not used). Solid pin `caba92afbb7e0e3a955562bfddb33d9f7b1b3fd3` (`ref/SOLID_NEXT`, the
`rx-pin3.noindex` builds, read only). Node 26.13.0, rustc 1.99.1, release builds, `RX_CORES=14`. The probes are in
`rx-arch.noindex/probes6/` (not committed): `linedump` (a binary on the crate as a library: every stored line of a parsed
program against the line its span starts on, counted three ways — the crate's, `\n` only; LSP's, `\r\n`, `\r` and `\n`;
TypeScript's, those and U+2028/U+2029), `compare.mjs` (one probe's diagnostics from `rxc check --json`, `ref/check.ts` and
the language server's `analyze` request to `rxc serve`, with the text as an editor holds it, a BOM removed), `count.mjs`
(the counts below, by regular expression), `corpus.mjs`, `tally.mjs`. Every result was written to a file and read whole.

### 6.1 Where a line is stored

**Counts per file** (`count.mjs`; regular expressions, so a count, not a proof: *field* a member declared as a line,
*param* a line handed down a call, *build* a value written into one (`line: e`, or the shorthand in a literal), *read*
`.line`, `["line"]` or a `{ line, .. }` pattern, *json* the key `"line"`, *computed* a line counted from an offset).

| file | field | param | build | read | json | computed |
|---|---|---|---|---|---|---|
| compiler/src/check.rs | 22 | 11 | 124 | 194 | 4 | 2 |
| ref/src/check.ts | 22 | 4 | 137 | 230 | 0 | 2 |
| compiler/src/parse.rs | 8 | 2 | 57 | 21 | 0 | 12 |
| ref/src/parse.ts | 10 | 4 | 43 | 31 | 0 | 12 |
| compiler/src/modules.rs | 0 | 10 | 71 | 14 | 1 | 0 |
| ref/src/modules.ts | 2 | 9 | 64 | 18 | 0 | 0 |
| compiler/src/ast.rs | 15 | 0 | 16 | 26 | 24 | 0 |
| ref/src/ast.ts | 14 | 1 | 12 | 0 | 0 | 0 |
| compiler/src/project.rs | 1 | 2 | 10 | 22 | 0 | 0 |
| ref/types/project.ts | 2 | 0 | 2 | 31 | 0 | 0 |
| compiler/src/emit.rs | 0 | 3 | 13 | 19 | 0 | 0 |
| ref/compile/emit.ts | 2 | 0 | 4 | 6 | 0 | 0 |
| compiler/src/spans.rs | 0 | 3 | 3 | 12 | 0 | 9 |
| compiler/src/serve.rs | 0 | 0 | 2 | 6 | 7 | 4 |
| compiler/src/model.rs, oxc.rs, infer.rs, main.rs, signature.rs, js.rs, devkeys.rs, words/ | 4 | 2 | 10 | 20 | 6 | 1 |
| ref/src/infer.ts, model.ts, scenario.ts, style.ts, errors.ts, scope.ts, signature.ts; ref/*.ts; ref/types/run.ts; ref/compile/build.ts, devkeys.ts | 16 | 4 | 20 | 41 | 1 | 1 |
| tooling/rx-language-server/src (17 files) | 1 | 0 | 77 | 85 | 0 | 18 |
| **total** | **119** | **55** | **665** | **776** | **43** | **61** |

Plain `.line` occurrences (the brief's "about 108" for check.rs is stale): check.rs 181, check.ts 230, emit.rs 18, parse.rs
16, parse.ts 16, modules.rs 11, project.rs 6, ast.rs 2. `check.rs` names a span once: **the checker never computes a line
from a span**; it reads every line from the JSON AST (`fn line(d: &Value)`, check.rs:1237) or from a node's stored field.

**What stores a line, by kind.**
- *The crate's typed AST* (ast.rs): the 12 `Decl` variants (`line: usize` beside `span`), `Stmt.line: u32`,
  `Markup.line: Option<usize>`, `ExprKind::StyleMap { line }`. An `Expr` has a span and no line. The parser's `Pat::Name`
  (parse.rs:3244) carries a line into the `Eq` it expands to.
- *`.d.rx` rows* (parse.rs:801–820, `JsDecl`): 8 kinds store a line; only `Import` and `Host` also have a span. Over the
  corpus below, 136 of 9,788 rows have a span.
- *The checker*: `Diagnostic.line: i64` (check.rs:28; `-1`/`0` for "no line", `MODULE_NOT_FOUND` is 0), symbols
  (`Sym::new(…, line)`), and 20 more plan and fact structs (check.rs:272 … 14418); `model.rs` 2; `signature.rs` 1.
- *The back ends*: `project.rs`'s `W.lines`, a `.rx` line per TSX line, from the declarations' lines (project.rs:111),
  which `ref/types/run.ts:77` keys its expected outputs by and `crate.ts --project` compares; `oxc.rs`'s `Build.lines`, a
  `.rx` line per print position: **the lowered module's source map is line-granular** because the AST it reads holds
  lines (emit.rs:3017 `at`); `modules.rs:68`/`modules.ts:153` pad a JS host's made-up program with `"\n".repeat(…)` so its
  lines fall where the host's are.
- *`ref/`* has **no spans at all** (`grep -i span ref/src` finds only the two `.d.rx` row kinds): its AST is lines
  (ast.ts: 12 declaration kinds, `Stmt.line?`, `Markup.line?`, `stylemap.line?`), counted per UTF-16 index (parse.ts:60).
- *The JSON AST* (`to_json`, ast.rs:856–1079) writes `"line"` on every declaration, statement, markup item and style map,
  and no span. `crate.ts` compares that JSON whole, so **parity compares lines and never spans**; the crate's spans are
  held only by `spans.rs` (CP-8: inside the source and the parent, a leaf's text is its name, a declaration's and a markup
  item's span starts on its stored line — **a statement's stored line is not checked**, see the plants below).
- *`rxc check --json` and `serve`*: `line` is the checker's stored line; `range` is computed from it — `Ranges::of(line)`
  (spans.rs:353) takes the nodes that *start on that line* and returns their extent, then `line_col` turns bytes into a
  1-based line and a UTF-16 column (spans.rs:318). A parse error's range is computed from its byte offset (serve.rs:56).
- *The language server* takes `d.range` from the crate's `analyze` as it is (index.js:116, `line - 1`); `rx-tsc` places a
  TypeScript error from offsets through Volar's map and counts lines itself (program.js:80), **counting a lone `\r` as a
  line end**, where the crate (ast.rs:45, spans.rs:304) and ref (parse.ts:60) count `\n` only.
- *The tree-sitter grammar* has its own positions and no stored lines: unaffected.
- *Expected outputs that hold a line*: scenarios 0 (of 275: diagnostics are matched by code); the language server's tests
  3 files (`verify.js`, `words-audit.js`, `tsc.js`); about 8 asserts in compiler/test, ref/units.ts and the LSP tests;
  bench's `onEdit` computes its lines from the edit; `eval/results/*/runlog.jsonl` (22 files) are records, never rerun.

### 6.2 Where line and span disagree

**Probes** (`probes6/p/`, each with an unbound `nope` where a diagnostic is wanted): CRLF, a lone `\r`, a BOM, a BOM with
CRLF, tabs, multi-byte text (é, 😀, 漢字, e + U+0301) on the diagnostic's line and on lines before, U+2028 in a string and a
comment, a multi-line record, a multi-line type (a `type` and a source's written type), multi-line JSX, a multi-line
template string with statements after it (LF and CRLF), a multi-line statement, a declaration word and its name on two
lines, and `.d.rx` rows over several lines (LF, CRLF, lone `\r`). **Corpus**: every `.rx` and `.d.rx` of the tree (1,029
files, 394 `.d.rx`) and every ` ```rx ` block of `scenarios/` (1,722), each as written, as CRLF, with crate.ts `--text`'s
wide characters, and both: 11,004 files.

**Stored line against span: no disagreement.** Over the corpus, 172,544 stored lines (declarations 52,768, markup items
74,120, statements 45,652, style maps 4): **0** differ from the line their span starts on, by the crate's count and by
LSP's, in all four variants; `check_spans` reports nothing on any program; the 136 `.d.rx` rows with a span agree.
(1,185 to 1,186 files per variant do not parse — scenario fragments and refused variants — and were not compared; 3,658
markup items store a line and have no span: the element a module's default component is shown as, which the parser
makes, MO-1c.) In-tree parity agrees: `crate.ts` 1,726/1,726 programs, `--text` 6,904/6,904, exit 0 each.

**Positive controls.**
- *Plant A* (in the probe, after parsing): every fifth statement's line one more. `linedump` reports 540 statements;
  `check_spans` reports **0**.
- *Plant B* (in a copy of `compiler/`, `probes6/plantB`, never committed): parse.rs:91 takes a statement's line where it
  **ends** (`c.lines.line(c.i)`) — the off-by-N a refactor could make. `linedump` reports 5,700 statements; `check_spans`
  **0**; `crate.ts` (default mode, the copy's `rxc`) **113/1,726 fail**, exit 1, each on a statement's `/line` (`S-action-1
  Program: …/body/2/line: ref 8 ≠ crate 17`); `compare.mjs` on `ml_stmt.rx`: `rxc check` and the language server place
  `UNBOUND` on line 7 (the statement's last), `ref/check.ts` on 4. So a wrong stored line is caught by parity when ref
  disagrees, and by nothing in CP-8: **spans.rs does not check statement lines** (it checks declarations' and markup's).

**What the probes found instead** — none a stored line against its span; each a place where the tools do not agree on
what a line *is*, or where a line is the wrong unit:

| # | repro | `rxc check --json` | `ref/check.ts` | language server | cause | a user sees it? |
|---|---|---|---|---|---|---|
| 1 | `bom.rx`: base program saved with a BOM | `PARSE` line 1 (`W-2: write in reactive scope`) | `PARSE` line 1 | `UNBOUND` line 5 (the editor's text has no BOM) | `Cursor::ws` skips `' '`, `\t`, `\r`, `\n` and not U+FEFF (parse.rs:171; parse.ts:67); nothing strips a BOM (no `feff` in main.rs, modules.rs, app.rs, vite.mjs, disk.ts, rxc.js) | **yes**: a file a Windows editor saved with a BOM fails `rxc check` (and presumably the build: the Vite path is UNMEASURED) with a message about writes, while the editor shows no such error |
| 2 | `cr.rx`: lone `\r` line ends | every diagnostic on line 1 (`UNBOUND` at 1:0) | line 1 | line 1 (`line: 0` to LSP) | lines are counted on `\n` only (ast.rs:45, spans.rs:304, parse.ts:60) while `\r` is white space to the parser (parse.rs:171); LSP and `rx-tsc` (program.js:80) count a lone `\r` | yes, for a file with classic-Mac line ends; how VS Code holds such a file is UNMEASURED |
| 3 | `cr_comment.rx`: the same, starting with `// a comment` | **no diagnostic, exit 0** | **ok, exit 0** | none | a `//` comment ends at `\n` only (parse.rs:174, parse.ts:68): it runs to the end of the file, and the program is empty; `libcr.d.rx` reads as **0 rows** | yes, silently: the module declares nothing and checks clean |
| 4 | `rec_ml.rx`, `jsx_ml.rx`, `ml_stmt.rx`: `nope` on the 3rd line of a record, an element, a statement | line 2 / 4 / 4 (the declaration's, element's, statement's first line) | the same | the same | by design (CN-1a, line-precise): a diagnostic holds the stored line of the node it is about, and its range is every node that starts on that line (spans.rs:353) — the expression's own span is never consulted | yes: the squiggle is two lines above the name, on the record's or element's first line; the three tools agree |
| 5 | `bom_crlf.rx`: a parse error at the end of a CRLF line | range 1:19, between the `\r` and the `\n` | — | — | `Lines::rest` and `line_col` count `\r` as a column (spans.rs:318–327) | cosmetic: one column past the line's text, which an editor clamps |
| 6 | `u2028.rx`: U+2028 in a string and a comment | line 4 | 4 | 4 | — | no: the crate agrees with LSP; TypeScript would say 6, but `rx-tsc` places by offset |

Where nothing disagreed: CRLF (`crlf.rx`, `tpl_ml_crlf.rx`), tabs (a tab is one column to LSP and to the crate), multi-byte
text on the line and before it (columns are UTF-16 in `line_col`, as LSP's: every range's start agrees with LSP's line and
column computed from its byte offset), multi-line types, template strings and the statements after them, `.d.rx` rows
(LF and CRLF). A declaration word and its name on two lines (`source⏎a := …`, `export⏎source …`, `action⏎go() …`) is a
`PARSE` error on the word's line in all three — the shape `crate.ts --text` exempts from CP-8 is a recovering parse of a
broken program, not a disagreement a user meets.

The language server was measured through its request (`rxc serve`, `analyze`, the native binary), which is what
index.js turns into LSP ranges; the WebAssembly build it prefers, Volar and VS Code's rendering are UNMEASURED, and so is
whether VS Code removes the BOM before the server sees the text (assumed, as VS Code documents).

### 6.3 What the refactor costs

**Byte spans as the only stored position in the crate**, line and column computed when printed:

- *ast.rs*: remove `line` from the 12 `Decl` variants, `Stmt`, `Markup` and `StyleMap` (15 fields, 16 builds,
  `Decl::line()`); `to_json` takes the source's `Lines` and **writes `"line"` computed** from the span, so the JSON AST,
  and with it parity, does not change. The 3,658 parser-made default-component elements take the component's span.
- *parse.rs*: 57 builds go (the cursor's `c.line()` at each declaration); `JsDecl` rows get a span (8 kinds; 2 have one).
- *check.rs*: **no change needed** for this step — it reads lines from the JSON AST, which keeps them (computed). Its 22
  line fields and ~320 builds and reads change only if diagnostics are to be placed on the expression (below).
- *spans.rs*: **stays**, smaller. Its line comparisons (two checks, ~10 lines) go, since nothing is recorded to compare;
  the containment and leaf-text checks stay (they hold the spans an editor and the projection read), and so do `Lines`,
  `line_col` and `Ranges` (they are the printing). Plant B says what to add before the refactor: a check that a
  statement's line is its span's — which the refactor then makes true by construction.
- *`--json`*: keep `line` and `range` (`start`/`end` line and column, `offsets`) as computed output; they are a contract
  with agents and editors, and costless to compute.
- *The language server*: no change (it reads `range`); align `rx-tsc`'s `lineStarts` (program.js:80) with the crate's
  line ends once #2 is decided.
- *tree-sitter*: unaffected.
- *Expected outputs*: the 3 LSP test files and ~8 asserts only if a placement changes; none for the storage step.
- *ref/*: unchanged by the storage step. "Spans everywhere" cannot hold there without giving `parse.ts` spans on every
  node (it has none), which is the bulk of the cost of anything beyond storage.

**Staged, parity green at each step:**

| stage | what | days | guard |
|---|---|---|---|
| 0 | fix #1 (strip a leading BOM once, where a source is read: rxc, modules' reader, `ref/disk.ts`, the Vite plugin) and #3/#2 (decide: count a lone `\r` as a line end and end `//` there, as JavaScript and LSP do, or refuse lone `\r` with a diagnostic) on both sides; add BOM and lone `\r` to `--text`'s insertions; add the statement-line check to `spans.rs`; turn `compare.mjs`'s "range = LSP's position from the offset" into a test | 0.5–1 | `crate.ts` default and `--text`; plant B must fail `check_spans` |
| 1 | the crate's typed AST without `line` (above): `to_json(&Lines)`, `Decl::line()` → `lines.line(span.start)`, emit's and project's `d.line()` the same | 1.5–2 | `crate.ts` default, `--text`, `--lower`, `--lower --dev`, `--project`; `linedump`'s count as a unit test |
| 2 (separate decision) | #4: a diagnostic carries the span of the expression it is about; `Ranges::of` gives way to that span; ref's AST gains a start offset (or a line) on expressions so ref places it on the same line | 4–6 | parity on diagnostics' lines; the LSP tests' 3 files change |
| 3 (with the oxc tree) | the lowered module's source map from spans, with columns (`oxc.rs` `Build.lines` → spans) | 1–2 | `--lower`'s map check, extended to columns |

Stages 0 and 1: **2 to 3 days**. With stage 2: 6 to 9. With stage 3: 7 to 11.

**With "the projection as an oxc tree" and the content mapper.** Our spans and oxc's (`oxc_span::Span`) are the same unit,
`u32` UTF-8 byte offsets, and so are the content mapper's tuples (item 1). A projection built as an oxc tree would give
each node the `.rx` span it comes from directly; the line table `W.lines` that item 2 says would have to be rebuilt from
the tree's spans is then derived from those spans, not from declarations' lines. So stage 1 goes **before** the tree
rewrite (it removes the second position the tree would otherwise have to carry), and is **independent** of feeding tsrs
through the mapper: the mapper reads `mappings` and `ranges`, already byte offsets, and no line. Stage 3 is the oxc-tree
work's own: the same nodes then carry spans into the lowered module's map.

### 6.4 Decision: adapt

Take P4 for the crate's typed AST: one stored position, the byte span, and lines and columns computed when printed
(stages 0 and 1, 2 to 3 days). Keep `line` as computed output in the JSON AST and in `--json`. Do not take it for `ref/`
now: its AST has no spans, parity keys on the JSON line, and giving `parse.ts` spans is a port of its own, worth doing only
for stage 2. The reason is not a disagreement — there is none in 172,544 stored lines, and parity catches a wrong one
when ref disagrees (plant B) — but that the second field is a copy nothing needs, which CP-8 checks only in part
(statement lines not at all), and which the oxc-tree projection would have to carry again. **Take now, before it**: the
BOM and lone-`\r` fixes (#1, #2, #3), which are bugs a user meets today and which parity cannot see, since both checkers
agree on them. **Decide apart**: stage 2, the placement on the expression (#4), which is what the review saw in
multi-line records and the only user-visible gain of the refactor.

**Done, 2026-11-29** (`positions-2026-11-29.md`): stage 0 had landed (d70e40eb, a754331c); stage 1 — no node of the
crate's typed tree, and no `.d.rx` row, stores a line (24 fields), each reader computing it from the span through the
program's `LineIndex`, the JSON tree and every diagnostic byte-identical — and stage 3 — the lowered module's map from
spans, with columns: ref/srcmap's maps lane 62.9% → 99.3% of identifiers on their line, the 9 runtime cases all on their
line. Stage 2 (the diagnostic on the expression) is not done. Two lines were decided in both parsers on the way: a
declaration starts at its `export`, and a destructuring `let`'s names are each on their own line.

---

## What item 6 will need

(Written before item 6 was named. Its baseline, taken at `e3a1f5a4`: `crate.ts` 1,726/1,726, `--text` 6,904/6,904; the
other modes and the bench were not rerun for item 6, which changed no code: UNMEASURED there.)

The brief names item 6 without saying what it is, only that it runs after the bug-fix agent lands its changes to
parse.rs, check.rs, emit.rs and the runtimes. Whatever it changes, it needs a baseline taken at the landed tree, before
its first edit, by the same commands as here:

- the tree (`git rev-parse HEAD`), Solid's pin and tsrs's version;
- `npm run crate` in every mode it touches (default, `--spa`, `--whole-program`, `--lower`, `--lower --dev`, `--project`,
  `--text`), with the program and mapping counts (here: 1,718 / 872 and 50,723 / 1,750 and 101,434);
- `node bench/run.mjs --check --strict` with `RX_NO_CACHE=1`, the scorecard's columns;
- `layers.mjs` over `compiler/src` (here: 74 edges, 9 upward with 34 uses, one cycle of 13 modules, 4 files over 2,000
  lines), since the landed fixes may add edges or lines;
- if it touches the projection or emit's mappings: this spike's `run.mjs` over the same 121 units (here: 97 errors, 78
  in place, 19 a column early), and plants A and B as positive controls;
- timings, if it claims speed: release builds, `scripts/heavy.mjs --exclusive`, cold and warm apart.

## The spikes

`rsvelte-2026-11-28/` holds the scripts as they were run from a folder beside the checkout (`rx-arch.noindex`, with the
worktree at `rs/`, `ts7/` holding `typescript@7.1.0-dev.20261102.1`, and rsvelte's clone): `layers.mjs` (item 3),
`stage.mjs` (stages tasks into `bench/.out/ws`), `build.cjs` (the store), `mapper.mjs` (a Node mapper with the same protocol,
not used for the numbers above), `run.mjs` (the three arms), `summary.mjs`, `rxc-project-time.mjs`. They are a record, not
a tool: paths are relative to that folder.
