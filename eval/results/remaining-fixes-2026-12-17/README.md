# Remaining fixes after the safety pass, 2026-12-17

Working tree on `fix/phase-1-action-safety` (HEAD `0210027b`, all earlier work uncommitted and kept). Reviewed compiler
of the previous pass: `4e917155…`; this pass's final compiler and runtime are in [Verification](#verification).
Probes are in [probes/](probes), their logs in [logs/](logs), the local CI script in [tools/ci.sh](tools/ci.sh) and its
logs in [ci/](ci). Heavy workspaces were written to the session's scratch folder and removed.

## 1. `bench/run.mjs --check --strict`: query-mutation and sequential-awaits

| Task | Hand-written words before | After | Recorded (scorecard) |
| --- | ---: | ---: | ---: |
| query-mutation | 27 | 20 | 26 |
| query-forward (same declaration) | 14 | 9 | 14 |
| sequential-awaits | 3 | 3 | 0 |

- **query-mutation: fixed.** The words are counted against the draft that `rx-declare` makes with the task's own
  `declare` flags. The task drafted `@tanstack/solid-query` with `--overlay` only, so the client's context
  (`export context queryClient`, `uses(queryClient)` on `useQueryClient`, `provides(queryClient)` on
  `QueryClientProvider`) counted as hand-written, although `rx-declare --run` finds it by running the hooks (as the
  Kobalte tasks already declare with `--run --dom`). The task now says `["--overlay", "--run"]` for that package, in
  query-mutation and in query-forward, which shares the declaration. No row of the `.d.rx` changed; only its header
  comment now says where the context rows come from. Every check of both tasks is unchanged and green (query-mutation
  3/3 good, 6/6 types, 5/5 bad, 7/7 run). An attempt to drop `useQueryClient`'s answer type lost the
  `IO_IN_REACTIVE` bad check and was reverted. (The working tree already held, from the previous pass, `handler` on
  `mutationFn` and the matching change of one bad variant to a TypeScript check; this pass did not touch them.)
- **sequential-awaits: irreducible blocker, not changed.** Its bad variant, two independent loads awaited one after
  the other, is caught by the advice `ASYNC_WATERFALL`, which by design fires only for imports declared `pure` (two
  awaited io calls are not advised: their order may matter). `api.js` records each call on `globalThis.__backend`, and
  drafts never write `pure` (generated declarations claim only what is proven). So at least `pure` on `loadUser` and
  `loadNews` must be written by hand; the file has 3 (`loadTeam` too, which the good variant's chain uses). At HEAD's
  scorecard (`0` words) the bad variant was red with no `known` reason, so strict failed there too. Raising the recorded
  number or marking the variant `known` is the user's decision; neither was done.

`node bench/run.mjs query sequential-awaits --check --strict` → 1 problem: `sequential-awaits · hand-written words: 3,
was 0` (the full run is in the CI below).

## 2. tree-sitter on every `.rx` and `.d.rx` on disk

`tooling/tree-sitter-rx/scripts/parse-all.mjs` (`pnpm run parse:all`) walks the checkout on disk, tracked or not, asks
`rxc parse` (a new subcommand: module, declarations or signature, or the line and column where it stops) what each
file reads as, and fails when a file rxc reads as a module or a declaration file has an `ERROR` or `MISSING` node.
Files under `dist`, `.out`, `.cache`, `.work`, `.test`, `.scratch`, `.upstream` or a `*.noindex` folder are classed
as output; `node_modules`, `target` and `.git` are not walked.

| class | rxc reads as | tree-sitter | files |
| --- | --- | --- | ---: |
| source | module | ok | 815 |
| source | declarations | ok | 308 |
| source | signature | error | 1 |
| source | rejected | error | 2 |
| source | rejected | ok | 4 |
| output | module | ok | 6,590 |
| output | declarations | ok | 5,780 |
| output | signature | error | 3,009 |
| output | rejected | error | 1,183 |
| output | rejected | ok | 22 |

17,714 files; 1,130 are source (455 tracked, ≈675 untracked author files: the reported number). Before this pass 111
files rxc reads failed tree-sitter; now none does. The source files tree-sitter still rejects: a historical evidence copy
of an old printer's output (`eval/results/review-safety-2026-12-17/edits-dist-before/index.d.rx`) and a negative
fixture (`ports/tanstack-solid-query/test/gaps/new-expression.rx`), both rejected by rxc too; the 4 rxc rejects that
tree-sitter reads are semantic checks in `ports/audit/cases`. `ref/soundness/focused/legacy.d.rx` is a byte-for-byte
fixture of the old signature printer. Compiler-printed signatures (`rx-signature=4`) are a separate generated format the
grammar does not cover (a stated limit). No file rxc rejects lost its tree-sitter error (0); the stricter component
props rule makes 55 more invalid files error, as rxc does.

Grammar: generic components, `rejects(…)` on actions, row lists (`for x in xs { … }` with an optional `return`),
`handler`/`tracked`/`key`/`keyed`/`io`/`setup`/`cleanup` as type words and as names, `fn` as a parameter name,
`import("x").T` types (one `import(` token; upstream tree-sitter-typescript fails `(import("x").B | null)[]` too),
`in`/`out` variance, `asserts`/type predicates on fn returns, declaration rows `io`, `setup`, `uses(ctx unless x)`,
`controls(value by onChange default x)`, content shapes, `<style>` with attributes, `server`/`client` import names.
Component props must be `(name: { … })` or empty, as rxc says. Corpus: `pnpm test` 87/87 (new `test/corpus/sources.txt`,
8 tests, one an `:error` test); `parse:repo` 455/455; queries check OK. The S-module-77 type fix is kept. CI:
`.github/workflows/tree-sitter.yml` gains the `against-rxc` job (`cargo build --release --bin rxc`, `pnpm run parse:all`),
and runs when the crate's parser, declaration reader, scanner or signature reader changes.

## 3. Callback timing and package contracts

**What the facts allow.** `probes/timing.mjs` and `probes/timing2.mjs` (logs/timing*.log) vary when a library calls a
callback it is given — during the call, in an effect's apply, deferred with `onFlush`, from a returned trigger, never;
an action awaiting, dropping or catching the callback's answer, or awaiting first; a component calling a prop while it
renders, from a handler, in an effect, never; a factory's trigger delivering at once or after an `await`, with and
without `handler` — against apps giving a writing closure, a writing action, an action that starts a release, one that
fails, a reading closure, a `currentTarget` reader. For every variant the app's diagnostics are the same with the library
read as source, installed, through an installed re-export, and through a re-exporting function of another package.
Every pair of variants was then installed stale (the dependent built against one, the library rebuilt as the other): when
the library's row changed, the app got `STALE_PACKAGE`; when it did not (an effect's apply ↔ `onFlush` ↔ returned trigger
↔ never; `catch` ↔ awaiting first; a component's handler ↔ its effect), rebuilding the dependent gave a byte-identical
dist (JS, signature and contract) and the same verdicts. The verdicts read three timing facts, all in the row: during the
call (`runs`, `borrows`, a component's `calls`), what happens to the callback's answer (`awaits`, `accepts`), and
`handler` (only outside computations; proven by the body for an `.rx` fn, `HANDLER_NOT_PROVEN` otherwise). Spec/09 MO-9
now says so.

**The blind spot.** A library's contract held digests only of its native `.rx` dependencies. A JavaScript package's
declaration (`.d.rx` shipped beside its JS, a shared `@rx-types` one, a generated draft) was recorded only by name in
`trust`. `probes/jsdecl.mjs`: a library whose closure writes state because `later(f: handler () => void)` calls it later
stayed valid when installed beside a `jsleaf` whose declaration dropped `handler`, typed the callback `any`, made `later`
io, or removed `later` — while rebuilding the library refused it (`IO_IN_FN`, `REACTIVE_WRITE_IN_OWNED_SCOPE`).

**The fix: contract rows 3.** `rxc build --lib` lists, per target, `declarations`: each installed JS declaration a
module was checked against, by specifier, with a digest of the row of every name it imports (aliases resolved to the
imported name), closed over the declared names that row mentions (a type its parameters name, a context, an error).
A row is the export's text up to the next row, comments and white space out (`packages::DeclarationRows`, ref's
`DeclarationRows`). The project's own `rx-types/` and declarations beside the package's own JS are its author's words
and are not listed. On install the declaration is found as the package's own modules would find it now; a changed row
is `STALE_PACKAGE` ("the declaration of jsleaf changed for `later`, which it was checked against"), a missing name
"no longer declares", a missing file "is no longer installed"; a generated draft not yet drafted at the installing app is
not stale. The JS behind a declaration stays trusted (the contract's `trust`); only its claims are compared. No
evaluator: a declaration is compared as text. `CONTRACT_ROWS` 3: a contract of rows 2 is stale with "written by an
earlier rxc"; packages must be rebuilt (the CI below rebuilds every port and `packages/edits`).

| jsdecl.mjs change to `jsleaf`'s declaration | installed library, and through a barrel | rebuilt library |
| --- | --- | --- |
| comment, unused row changed, row added, JS only | ok | builds |
| `later` loses `handler` | STALE_PACKAGE (`later`) | IO_IN_FN |
| `later`'s callback typed `any` | STALE_PACKAGE (`later`) | REACTIVE_WRITE_IN_OWNED_SCOPE |
| `later` made io | STALE_PACKAGE (`later`) | builds (a conservative refusal) |
| `later` removed | STALE_PACKAGE (no longer declares) | REACTIVE_WRITE_IN_OWNED_SCOPE |
| named type `Job` loses `handler` (beside, shared, generated) | STALE_PACKAGE (`Job`), through two barrels and an aliased import | — |
| declaration gone (beside, shared) / generated draft gone | STALE_PACKAGE / ok | — |
| the app's own `rx-types/` says otherwise / says the same | STALE_PACKAGE / ok | — |

Covered in the crate (`packages::tests`, 2 new), ref (`src/contract.ts`, `src/modules.ts`, `installed-fixture.ts`,
S-action-5's fixtures at rows 3), the library build (`build-lib.mjs`), `compiler/test/contracts.mjs` (crate and ref
must agree; 8 new cases through an aliased import and a re-exporting package), and the editor
(`tooling/rx-language-server/test/watch.js`: 3 new checks; 71 pass). Docs: spec/09 MO-9, spec/99, guide/packages.md.

Limits: a declaration the installing app finds above `node_modules` (`rx-types/` at its root) is the one compared, so
an app that overrides a shipped declaration makes dependents built against the shipped one stale; an app's
`src/rx-types/` is not on that path. A generated draft is compared only where the app has one.

## 4. Browsers beyond Chromium, bursts and responsiveness

Playwright 1.66's Firefox 162.0 and WebKit 27.2 were installed into `compiler/node_modules/.ms-playwright` (git-ignored,
648 MB; Chromium 160 is linked there from Playwright's cache), with `PLAYWRIGHT_BROWSERS_PATH`. Nothing was installed
outside the checkout. Playwright's WebKit is not Safari: no Safari, iOS or Android browser was run. Playwright's WebKit
has no `scheduler.postTask`; Firefox and Chromium have it.

**The ≈2.8 s click was Playwright, not the page.** `probes/resp2.mjs` measures in the page: real input at the button's
coordinates 300 ms into a 3,000-update burst at 1 ms each (MessageChannel, worker, WebSocket frames from a local server),
then when its handler ran and the next frame came, against the time Node dispatched it. The handler ran ≤3 ms after
dispatch in Chromium, ≤100 ms in Firefox and ≤50 ms in WebKit, before and after this pass. With Playwright's own
`click()` the same click took 2,753–2,764 ms in Chromium (and 2,781 ms in Firefox for WebSocket frames) while the event
reached its handler 0–1 ms after it was made: Playwright's actionability checks run through the page's main thread as an
ordinary task, queued behind the burst.

**The real problem: ordinary tasks starved.** An ordinary timer the page asks for as the burst starts, due in 300 ms,
came 2.73 s late in Chromium with `postTask` (≈0.73–1.3 s without), and 2.74 s late in Firefox during a WebSocket burst.
The feedback guard counts "a second without a browser turn" before pacing guarded runs, and observed a turn with a
`postTask` at `user-blocking` priority, which jumps every queue: with `postTask` it never paced a burst, whose 3,000
effect runs then held every ordinary task. A turn is now a `setTimeout(0)` and a `MessageChannel` message posted
together having both run (ref/compile/effect.ts `nextTurn`, spec/02 C-3). A timer alone was tried first and made WebKit
worse (it serves timers ahead of messages: fetch answers waited 3 s, bursts were no longer paced); engines starve
different queues, so both are required.

| resp2.mjs (logs/resp2-*.jsonl), 3,000 updates at 1 ms | timer late, before → after | burst, before → after | click handler after dispatch |
| --- | --- | --- | --- |
| Chromium, `postTask` (MessageChannel, worker, WebSocket) | 2,728–2,744 → 731–1,394 ms | 3.03–3.05 → 1.03–1.70 s | ≤3 ms |
| Chromium, no `postTask` | 730–1,296 → 731–1,358 ms | 1.0–1.8 → 1.0–1.7 s | ≤3 ms |
| Firefox, WebSocket (`postTask`) | 2,741–2,763 → 427–657 ms | 3.0–3.1 → 1.8–2.0 s | ≤78 ms |
| Firefox, WebSocket (no `postTask`) | 937–1,734 → 258–319 ms | 1.4–2.1 → 1.6–1.8 s | ≤45 ms |
| Firefox, MessageChannel and worker | 0–3 → 0–2 ms (not paced: nothing waits) | ≈3 s | ≤83 ms |
| WebKit (no `postTask`) | 20–33 → 24–29 ms; fetch ≤1,006 ms | ≈1.0–1.1 s | ≤50 ms |

Ordinary tasks can still wait up to the second before pacing starts (≤1.4 s measured in Chromium); the one-second
threshold is C-3's and was not changed.

**Maintained tests.** `bench/misuse/apps/primitives/composition.mjs` runs in any engine (`RX_BROWSER`; the harness's
`browser()` launches it): new WebSocket bursts (1,500 frames finite, 3,000 at 1 ms slow, from the suite's own RFC 6455
server, no package), and the slow bursts now assert in the page that the unrelated click's handler ran within 1 s of
dispatch and an ordinary timer came less than 2.2 s late (with the old turn it fails: "an ordinary timer came 2741 ms
late", logs/composition-chromium-old-turn.log). The no-`postTask` copies are skipped in WebKit. It covers the fallback
scheduling, legitimate heavy bursts, real feedback loops (ping-pong, prop `onFlush`, factory), keyed remounts through
four routes, cleanup autosaves, Escape during delayed saves, releases and dispatch-time reads, in development and
production. Chromium 84/84, Firefox 84/84, WebKit 72/72 (logs/composition-*.log; 78 before, in Chromium only). CI:
`.github/workflows/browsers.yml`, a matrix over the three engines on Linux.

## Verification

Final code: rxc `7f59422a7f802b048add2545a9c648f2645ce4dc65026bf3ac187e3f8cfb89e1` (release build), runtime
`runtime/dist/web.js` sha256 `65b47d057508d2c3…`, `packages/edits/dist` rebuilt (`rxc build --lib`, rows 3).

`bash tools/ci.sh <dir>` runs every job of `.github/workflows` in this checkout, plus this pass's additions, one after
another, each limited to 25 minutes, with `SOLID_NEXT`, `SOLID_VITE_PLUGIN` (the fork) and `PLAYWRIGHT_BROWSERS_PATH` set.
One line per job is in [ci/summary.txt](ci/summary.txt); the logs are next to it. **71 jobs; 70 exit 0, 1 fails:**
`bench-strict`, whose only problem is `sequential-awaits · hand-written .d.rx words: 3, was 0` (section 1).

| area | result |
| --- | --- |
| crate | `cargo test --release` all ok; installed types 1/1; `npm test`; packages "370 safety and control programs in both checkers" |
| ref | typecheck; `npm test`; oracle / compiled / SSR 278/278 each (11, 5, 0 recorded divergences, as before); types 412/0; rejections |
| parity | ref-crate, spa, whole-program, editor 1681/1681; lower 435/435; project 650/650; nodes 8839/8839; types 11909/11909; equiv 219/219 |
| safety | soundness 852/852 (0 missed); handlers 1500, 0 missed, 0 parity differences; props-extended 0 missed (10 valid refused, as before); bounds 8/8; focused 95; literals ok. `ref-props`' "lower it" note (43 of 156) was printed by the earlier passes too |
| compiler tests | vite 28, vite-gate 28, vite-cache 13, build-lib 32, abi 34, runtime-abi 38, edits 109, edits-schedules 0 wrong, confined 55, ssr-setup-wait 178, ssr-module-host 31, followup 23 run / 55 refused / 0 faults, and 13 more, all passing |
| runtime | `npm test` |
| editor | language server's whole `npm test` (watch.js 71), browser test, `bench/editor.mjs` |
| parser | tree-sitter corpus 87/87, `parse:repo` 455/455, `parse:all` 0 failures |
| browsers | composition.mjs: Chromium 84/84, Firefox 84/84, WebKit 72/72 |
| ports | solid-primitives, formisch, tanstack-solid-query, tanstack-solid-router, kobalte, ui-sdk, each rebuilt (`RX_PORTS_REFRESH=1`), all pass |
| bench strict | 1 problem (above); every other task is as recorded |

**Paired benchmark** (`run.mjs --apps primitives --modes reviewed,native`, then compare, composition, listeners,
lifetimes and the control test; [paired/](paired)): reviewed 26 RX / 12 TS / 32 combined, native 21 / 10 / 28, 10/10
valid variants, 22 checks, 0 projected; controls 0 RX, 0 TS, runtime 22/22 in both modes. Unchanged from the previous
pass. `compare.mjs` against that pass's run (`bench/misuse/.out/review-fixes-20261217b`): 50 rows, the same 50, 0 static
verdicts and 0 runtime outcomes differ. No new false positive and no case lost. The automatic cleanup checks (lifetimes,
listeners, composition's cleanup autosaves) pass.

**Cost.** Contracts of Solid Primitives' 110 modules: 48,395 bytes, up from 44,435. The +3,960 bytes are the empty
`"declarations":{}` of each target: no port imports an installed JS declaration (each uses its own `rx-types/` or relative
files). Signatures are unchanged (346,901 bytes). Check time of the installed app (`cost.mjs`, 31 rounds; the previous
pass's binary was not kept, so it is timed against its recorded numbers, under a load average of 10–17): reviewed median
8.39–8.47 ms (was 8.16), native 14.16–14.52 ms (was 13.24). Contracts with no `declarations` entry do no extra lookup, so
this difference is not attributed to the change. It is not proven either: this pass did not time the earlier binary
under the same load. Wall time of the whole CI: about 60 minutes, `ref-ssr` 313 s, `paired` 450 s, `ls-test` 281 s.
Browsers: 637 MB in `compiler/node_modules/.ms-playwright`.

**Outstanding.** `sequential-awaits` strict (section 1; the user's decision). Not covered or not tested:
- Compiler-printed signatures in tree-sitter.
- Safari and mobile browsers (only Playwright's WebKit ran).
- `browsers.yml` was written but has not run on GitHub; its three jobs ran here on macOS.
- Ordinary tasks can wait up to about 1.4 s before pacing starts.
- The declaration comparison works on text, so declaration lookup still has the limits listed in section 3.
