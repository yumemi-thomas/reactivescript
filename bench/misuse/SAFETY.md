# Remaining fixes, 2026-12-17 (fourth pass)

The paired run uses the final compiler `7f59422a7f802b048add2545a9c648f2645ce4dc65026bf3ac187e3f8cfb89e1` with runtime
ABI 3 and contract rows 3. Its logs are in
[eval/results/remaining-fixes-2026-12-17/paired](../../eval/results/remaining-fixes-2026-12-17/paired), and the whole
pass is described in [its README](../../eval/results/remaining-fixes-2026-12-17/README.md). Scores are unchanged:
- upstream: 26 RX, 12 TS, 32 either;
- installed native: 21 RX, 10 TS, 28 either;
- 10/10 clean variants, 22/22 baseline checks and 0 projected catches in each mode.

[lib/compare.mjs](lib/compare.mjs) against the third pass finds the 50 rows identical. The control test passes.

Here is what happened to the third pass's limits:
- **WebSocket bursts** are now in `composition.mjs`. The suite runs its own RFC 6455 server, with 1,500 frames
  finite and 3,000 frames at 1 ms slow.
- **Firefox and WebKit run.** `RX_BROWSER=chromium|firefox|webkit` picks the engine that the harness's `browser()`
  launches. The results are Chromium 84/84, Firefox 84/84 and WebKit 72/72 (WebKit has no `postTask`, so those copies
  are skipped). [.github/workflows/browsers.yml](../../.github/workflows/browsers.yml) runs the three engines on Linux.
  Playwright's WebKit is not Safari, and no Safari or mobile browser was run.
- **The 2.8 s click came from Playwright's `click()`.** Its actionability checks queue behind the burst. Real input
  at the button's coordinates reached its handler at most 3 ms (Chromium), 100 ms (Firefox) or 50 ms (WebKit) after
  dispatch.
  - The real fault was that ordinary timers were starved, arriving 2.7 s late, because the guard saw a "browser turn"
    in a `user-blocking` `postTask`. A turn is now a timer and a `MessageChannel` message, and both must have run (C-3).
  - Timers are now at most 1.4 s late. The slow bursts assert in the page that the handler runs within 1 s and that
    the timer is less than 2.2 s late.
- **Callback timing.** The verdicts read three timing facts: `runs`/`borrows`/`calls`, `awaits`/`accepts`, and
  `handler`. All three are in the row, so a change to any of them makes dependents stale. Other timing changes rebuild
  to identical output.
  - The blind spot was in JavaScript declarations, which contracts did not record. Contract rows 3 adds a digest of
    each used declaration row, so a changed row is `STALE_PACKAGE`. Packages must be rebuilt.
- **tree-sitter** parses every module and declaration file that rxc reads, tracked or not (1,130 source files and
  16,584 outputs on disk). `pnpm run parse:all` checks this against `rxc parse`, and CI runs it. Compiler-printed
  signatures are still not covered.

Cost:
- Contracts grow from 44,435 to 48,395 bytes, all of it an empty `declarations` per target.
- Signatures are unchanged.
- The median check time is 8.39–8.47 ms reviewed and 14.16–14.52 ms native, on a loaded machine. That is against the
  third pass's recorded 8.16 and 13.24; the third pass's binary was not kept, so the two were not timed side by side.

# Review fixes, 2026-12-17 (third pass)

Paired run at HEAD `0210027b` with working changes, final compiler
`4e91715584065bba6608aa4c28885ffe6c486c32a04c529966ea42a090ab17b6`, runtime ABI 3. Logs are in
[eval/results/review-fixes-2026-12-17/paired-final](../../eval/results/review-fixes-2026-12-17/paired-final). An
earlier run with compiler `deb098ac`, before the `SNAPSHOT_INITIALIZER` fix that local CI's bench check required, is in
[paired](../../eval/results/review-fixes-2026-12-17/paired). The two runs agree on all 50 rows (`compare-with-first.log`). Each mode had 40
edits, 10/10 clean legitimate variants, 22/22 browser baseline checks and zero projected catches. The fixes and their
before/after probes are in [eval/results/review-fixes-2026-12-17](../../eval/results/review-fixes-2026-12-17/README.md).

| Compiler and package | RX | TS | Either |
| --- | ---: | ---: | ---: |
| Second pass (`5cb162d2`), upstream | 26 | 12 | 32 |
| Second pass (`5cb162d2`), installed native | 21 | 10 | 28 |
| This pass, upstream | 26 | 12 | 32 |
| This pass, installed native | 21 | 10 | 28 |

The totals do not move. [lib/compare.mjs](lib/compare.mjs) against the second pass finds the 50 compared rows
identical in verdict and runtime outcome. The control test passes 2/2.

- **Kept.** p01 and p02: one listener open and none left after each close. p03 is still refused. p12 has zero pending
  timers. p40 has zero ticks after unmount. p02 and native p29 stay valid: native p29 gives `[1,1,1,0]`, and reviewed
  p29 gives `[1,2,3,0]`, as before. p24 is refused by `EXPIRED_EVENT_FIELD` in both modes. p36 gets `DRAFT_IDENTITY`
  advice in both modes. Unkeyed, it sends `draft A` to note 2; keyed, it sends `note 2`.
- **Runtime behaviour, not static catches.**
  - A release kept by a listener is no longer run early (EF-5a): a focus lock survives typing and is released when
    its listener lets go.
  - The feedback guard (C-3) counts every guarded run and paces itself on browser tasks. It uses `postTask` when the
    browser has it, else `MessageChannel`. Once a loop is past 1,000 runs and a second, it runs throttled. It stops
    only after three windows that each restarted themselves, about a second apart. Finite bursts (3,000 worker,
    MessageChannel or cached-await steps at 1 ms) finish with the page answering, with and without `postTask`. Real
    loops stop after about 2 s. Keyed remount loops (through `onFlush`, a cached `await`, a callback or `onSettled`)
    stop too, where they used to freeze the tab.
  - A narrowed region copies its values at close only when a closure or child can read them later. Otherwise it is a
    plain `Show`, and closing 20,000 rows costs about 0.3 ms again.
- **New static refusals**, none in the 40 edits:
  - `PROP_AFTER_AWAIT` also covers an alias of the whole props (`let p = props`), a name narrowed by `{if}` read after
    a wait, and a closure handed to a host that reads props beside a value the run took.
  - Only paths that reach the continuation count: an early `return`, a `throw` or a `catch` that returns does not
    make a later read late.
  - A package contract (rows 2) now holds the `.d.ts` statements of each used export, followed through relative
    declaration files and `export *`. So a used type that gains a required field, or a component that gains a
    required prop, makes the importer `STALE_PACKAGE`. Contracts written by earlier compilers are stale too, so
    packages must be rebuilt.
- **Fewer false alarms.** `DRAFT_IDENTITY` treats a one-item row of an id (`for id in [cur.id]`) as a key.
  `EFFECT_WRITES_OWN_SOURCE` points at the write, not the effect.
- **A lost catch restored.** `source seeded := fmt.total()`, a seed read through a closure of a constant record, was
  accepted again since an earlier round let constant equations skip `peek`; bench `frozen-read` caught the loss. Both
  checkers now count what the closures a seed calls read. None of the 40 edits is of this shape.

[composition.mjs](apps/primitives/composition.mjs) has 39 checks per mode (78 in all), passing in development and
production. New checks: slow bursts (worker, MessageChannel, cached await) run with and without `postTask`, asserting
which one ran; bounded keyed remounts through four routes; a focus lock kept by its listener. The bounded-feedback
checks wait 600 ms for quiet, where they used to wait 200 ms: a throttled loop can pause about 200 ms for garbage
collection. They also check that the loop stays stopped for 500 ms.

Cost: signatures 346,901 bytes, unchanged; contracts 43,445 to 44,435 bytes over 110 files (the `rows` field).
Median check time 8.16 ms reviewed and 13.24 ms native, against 8.16 and 13.37 for the second-pass compiler timed
on the same machine in the same session (the first run, on a busier machine: 16.82 and 23.87 against 16.67 and 24.01).

Limits:
- A WebSocket burst is measured in the probes (`f1.mjs`), not in `composition.mjs`.
- Only Chromium was run.
- When a loop takes `postTask`, an unrelated click lands only when the burst drains (up to about 2.8 s in `resp.mjs`).
- The contract does not hold callback timing ("apply defers its callback" stays compatible).
- Untracked `.rx` files under `ports/` and `bench/misuse/apps` still have grammar gaps in tree-sitter. CI parses
  tracked files only.

# Safety round after the review, 2026-12-17 (second pass)

Paired run at HEAD `0210027b` with working changes, compiler
`5cb162d2b3e0e3d637eda1bc236eed7bc7af125e3f9eb2b188089890b29047a4`, runtime ABI 3,
`bench/misuse/.out/safety-round-20261217` (`run.log`, `compare.log`, `listeners.log`, `lifetimes.log`,
`composition.log`, `cost.log`, `compare-cases.log`). Each mode had 40 edits, 10/10 clean legitimate variants, 22/22
browser baseline checks and zero projected catches.

| Compiler and package | RX | TS | Either |
| --- | ---: | ---: | ---: |
| Previous rebuilt (`a834cd73`), upstream | 26 | 12 | 32 |
| Previous rebuilt (`a834cd73`), installed native | 21 | 10 | 28 |
| This round, upstream | 26 | 12 | 32 |
| This round, installed native | 21 | 10 | 28 |

The totals do not move, and none was bought. [lib/compare.mjs](lib/compare.mjs) finds the 50 compared rows identical in
verdict and runtime outcome. What changed is outside the 40 edits.

- **Kept from before.** p01, p12 and p40 still clean up automatically in native mode (listeners: one open, zero after
  each close; p12 zero pending timers; p40 zero ticks after unmount). p02 and native p29 stay valid (p29 `[1,1,1,0]`).
  p24 stays refused, now by both kinds of `EXPIRED_EVENT_FIELD`. p36 still gets `DRAFT_IDENTITY` once per mode and
  still sends `draft A` to note 2 when unkeyed; keyed it sends `note 2`.
- **Runtime prevention, not static catches.** The feedback limit now needs 1,000 repetitions and a second without a
  browser task. 5,000 worker messages, 5,000 WebSocket messages, 1,500 MessageChannel tasks and 1,500 cached awaits
  finish in development and production, at CPU throttle 1 and 6. Real loops (ping-pong, `onFlush` through a prop,
  cached-await chains, nested `onFlush`) stop within about 1.0 s. Development Solid's own guard stops a synchronous
  ping-pong after about 100 ms. An action launched from an effect no longer holds unrelated writes (DV-35). Narrowed
  values read after their region closed give the last value. Each of these is a runtime behaviour, and none adds to
  the static columns.
- **New static refusals**, none in the 40 edits: `PROP_AFTER_AWAIT`, `RELEASE_AS_UPDATER`, cleanup words where no
  contract is read, event controls after an `await`, and feedback through a cleanup or `onSettled`. A scan of 2,070
  programs (conformance requests, examples, ports, benchmark) found them only in the intended rejected scenarios and
  in one real bug, `ports/solid-primitives` `animation-platform.d.rx`, whose `observe` dropped the cleanup its callback
  returns.

[composition.mjs](apps/primitives/composition.mjs) now has 26 checks per mode, passing in development and production.
The three feedback checks assert that the loop stops and stays stopped within 2.5 s, where they used to count exactly
1,000 or 2,000 runs. New checks: two finite bursts (1,500 MessageChannel tasks, 1,500 cached awaits, an unrelated
button answering afterwards), an action launched from an effect that leaves an unrelated write visible (DV-35), and
acquisitions made through `forEach`, a condition and `map` in an apply block (all released on rerun and close).

Cost: signatures 346,901 bytes and contracts 43,445 bytes over 110 files, unchanged. Median check time 8.92 ms
reviewed and 14.18 ms native, against 8.83 and 14.13 before.

Limits, as measured: a release inside a `Promise`, a record field or a tuple that is not annotated is not tracked.
A closure that overwrites a release it kept loses the older one. A host that never answers keeps an action pending.
`DRAFT_IDENTITY` stays advice. In development, a long action launched by an effect can show the runtime's
`rx:DV-35` write in Solid's hold report.

# Compositional safety review, 2026-12-17

The historical cases and denominator are unchanged. Each row below is a
full paired RX, TypeScript and Chromium measurement at HEAD `0210027b`
with working changes. Each mode had 40 edits, 10/10 clean legitimate
variants, 22/22 browser baseline checks and zero projected catches.

| Compiler and package | RX | TS | Either |
| --- | ---: | ---: | ---: |
| Fable review, upstream | 26 | 12 | 32 |
| Fable review, installed native | 24 | 10 | 31 |
| Rebuilt, upstream | 26 | 12 | 32 |
| Rebuilt, installed native | 21 | 10 | 28 |

Fable's paired compiler was
`f9ff72a79bee9df2e23f41abfe0fd3d1f3254bdb6ded6c48866319ea8c7c9742`.
The rebuilt compiler was
`a834cd73cd152cfc16140ce12040303ef7c8b12fdfc4ef0f53188fe61b666137`.
The f9ff pair was independently checked with [compare.mjs](apps/primitives/compare.mjs).
The full older run and the subsequent RX-only comparison recorded below
remain separate measurements.

## What the static totals leave out

Three native edits moved from refusal to safe execution in the tested
schedules. None is added back to the static score. [Listener and timer
probes](apps/primitives/listeners.mjs) observed the following.

- **p01** automatic effect teardown, including a copied and unused release,
  left one listener while open and zero after closing on both cycles.
  **p02** is valid native setup and gave the same counts. **p03** still
  drops a handler-owned release. Both the original and a dead local copy
  were refused.
- **p12** armed one flash timer. Closing the editor before expiry left
  zero pending timers and zero deliveries, matching explicit cleanup.
- **p40** bound a native timer in setup. It ticked before root unmount
  and had zero further ticks in two seconds, including in the conditional
  and explicitly returned cleanup controls. Upstream still refuses p40.

The other combined misses were p04, p19, p25, p27, p29, p31, p36 and p38
in both modes. Upstream p29 retained 1, 2, 3 and then 0 observer targets
across mount, two replacements and disposal. Native p29 is valid under
per-apply registration and held 1, 1, 1 and then 0, matching the controls.
In both modes p25 sent intermediate queries during 55 ms keystrokes with
a 150 ms delay. Debounce sent none. Both ended at `apricot`. In both
unkeyed p36 runs the second note got `draft A` and in both keyed runs it
got `note 2`. `DRAFT_IDENTITY` stays advisory. Use a stable identity or
reconcile intentionally. See [lifetimes.mjs](apps/primitives/lifetimes.mjs).

**p24** remains refused in both modes. A direct or captured parameter
read can use the dispatch element after a wait. Its current value is live.
Sending the event to a deferred reader can still lose the element. Arbitrary
records, helper forwarding and foreign code are outside that guarantee.
A method's typed return can expose cleanup, while opaque or dynamic dispatch
can lose it. Manual usage checks cannot prove eventual release.

[Composition probes](apps/primitives/composition.mjs) passed 22/22 in each
of development and production Chromium. They cover success and rejection
after Escape, async finally, disposal, optimistic updates, cleanup launches,
source-held releases, partial failure, reentrancy, DOM fields, indirect
feedback and 1,500 independent flush callbacks. One repeating effect is
limited to 1,000 changed applies per turn. Flush nesting is bounded at 1,000.
This can stop finite work too. It does not catch loops that yield to other
tasks. A host that never answers can keep an action pending indefinitely.

## Verification, trust and cost

The [same-prop trial](apps/primitives/prop-reads.mjs) scanned 2,208 unique
sources from conformance requests, examples, ports and the benchmark.
2,173 parsed. Among 375 component action or statement-arrow bodies with
a wait, zero directly read the same prop field on both sides. Positive and
snapshot controls gave one and zero hits. This source-order trial excludes
nested callbacks and alias reasoning. With no natural candidates to judge
precision, no new warning was added. Snapshot identity before suspension.

Separate strict checks found 18 upstream and 22 native unverified rows.
The native count includes 15 reported package JS edges plus seven local
rows. Strict tools share the app's explicit acceptance list. A signature
stamp checks target and interface consistency. Neither this stamp nor
an accepted package proves JS purity, cleanup behavior or complete
dependency metadata. See [package contracts](../../guide/packages.md).

[Alternating CLI runs](apps/primitives/cost.mjs) used each compiler's
matching staged dependencies, four warmups and 31 timed processes per mode.
Median / p95 milliseconds for upstream went from 12.34 / 24.82 to
12.90 / 21.12 and for native from 23.35 / 35.16 to 23.79 / 41.02. These
include startup and are directional on a shared machine. Across 110 native
modules the signatures went from 347,054 to 346,901 bytes. The 110 entry
contracts went from 110,981 to 43,445 bytes. Private JS byte hashes are
no longer a freshness requirement.

The rebuilt checkers agreed on 1,675 programs, 433 lowering cases and
646 projection cases. The paired safety suite passed 117 cases. The
interpreter passed 276 scenarios and 33 units, compiled execution passed
276 with five recorded divergences, and streamed SSR and hydration passed
276. The deep-record wall-time assertion exceeded 200 ms under load.
The unchanged bounds suite then passed 8/8 twice with that case at 126 ms
and 141 ms.
All 617 focused probes matched the existing exception list. There were
608 parsed inputs, 18 exploratory cases, 38 extra refusals, 29 syntax
restrictions, 40 different diagnostics and zero checker disagreements.

The Rust suite passed 81 tests with one ignored. All 29 installed-package
checks, 32 incremental build checks, 38 ABI checks and the language-server
suite passed. The runtime passed five stream tests and 66 additional checks.
Edits passed 109 checks and 1,000 development plus 500 production schedules
with zero wrong results. All six faulty development controls were detected.
Tree-sitter passed 78 cases and parsed both migrated host declarations.
Solid Primitives passed its full port suite. Kobalte, Formisch, TanStack
Query and TanStack Router were build checks against existing host inputs.

For local evidence see `.out/completion-final/` for the two comparisons,
raw JSON, compiler snapshot, cost samples and suite logs. The three probe
logs are in `.out/completion-final-probes/`. [Reproduction steps](README.md#native-solid-primitives-comparison)
use a new output directory. Historical reports below keep the results and
semantics in force at the time.

---

# Safety follow-up, 2026-12-17

The commands in [README.md](README.md) use a fresh output directory. The historical
scores and cases are unchanged. The full paired run used compiler
`1166ee01ec63cae05106f318914cd4db4f796b188c46e1a35f056770f2aefb3f` on macOS
with Node 26.15.0. Each mode had a clean baseline, ten clean variants and 22/22
Chromium control checks. Strict declaration audits separately reported 18 unverified
rows upstream and seven native. Transitive host trust is reported separately by
the package loader. A clean baseline does not verify those hosts.

| Same 40 edits | RX before | RX after | TS both runs | Either before | Either after |
| --- | ---: | ---: | ---: | ---: | ---: |
| Reviewed upstream | 25 | 26 | 12 | 31 | 32 |
| Installed native | 22 | 24 | 10 | 29 | 31 |

Projected catches stayed at zero. The only changes in ordinary runtime outcomes
were refusals to compile. In both modes p24 previously ran with an incorrect
result and now gets `EXPIRED_EVENT_FIELD`. In native p40 the ordinary drive
previously saw no failure because it did not destroy the root. The old separate
probe recorded two ticks after destruction. Now `DISPOSER_DROPPED` prevents
that program from running. Upstream p40 was already refused.

After the full run, event checks were extended to more captured and suspended
reads, async forwarding and server host methods were adjusted, and the audit
was tightened. A fresh RX check with compiler
`f9ff72a79bee9df2e23f41abfe0fd3d1f3254bdb6ded6c48866319ea8c7c9742`
compared the error count of each edit and control with that run. Both baselines
were clean and all 100 counts matched. The full paired TS and runtime totals
above belong to the first snapshot.

## Separate probes

- **p01, p02, p03 and p40.** In native, copying the p01 or p03 release without
  using it was refused. The component owns p02. On each of two opens there
  was one bus listener and after each close there were zero. This is valid
  even though p02 remains in the denominator. Conditional p40 cleanup was
  refused. Returning the stop function from the effect allowed polling and
  left zero ticks in the observation window after disposal.
- **p25.** With 55 ms between keystrokes and a 150 ms delay, trailing throttle
  issued intermediate queries. Debounce issued none. Both eventually queried
  `apricot`. Choosing the desired behavior needs application intent.
- **p29.** A test observer counted live DOM targets on mount, twice on sentinel
  replacement and after disposal. Both explicit-cleanup controls gave
  `1, 1, 1, 0`. Without explicit cleanup the reviewed package gave
  `1, 2, 3, 0` and the native port gave `1, 1, 1, 0`. This is a lifetime
  hazard on replacement even when aggregate disconnect works at the end.
  The native host registers per-apply release. Aggregate and overlapping
  observations have separate port tests.
- **p36.** Editing note 1 and switching directly to note 2 before saving
  stored `draft A` under ID 2 in both unkeyed programs. With
  `<Editor key={current.id} .../>` both saved `note 2`. The checker gives
  `DRAFT_IDENTITY` advice on the unkeyed edit. Advice does not count as a
  catch. Persistent or reconciled drafts can be intentional.

Remaining combined misses in both modes are p04, p19, p25, p27, p29, p31,
p36 and p38. The ordinary drive still observed incorrect results on p04, p19,
p27, p31 and p38. Custom events, widened shortcut strings and CSS comments
make simple syntactic restrictions unreliable. Pagination visibility and cache
invalidation also need intent. The extra native miss is the valid p02.

## Cost and limits

An alternating local sample of separate release CLI processes checking the
clean SPA used four warmup rounds and 31 timed rounds per entry. Each compiler
used its matching staged dependencies. Median and p95 wall times in ms were
10.76 / 12.80 before and 15.06 / 18.20 after for native, and 8.74 / 11.86
before and 9.07 / 13.36 after for reviewed. This sample ran alongside other
tests during development. It includes startup and package validation and is
only directional.

Across 110 native modules generated declaration bytes changed from 347,051
to 347,054. The 110 new contract files occupied 110,981 bytes. Two host
declarations gained explicit cleanup annotations. The timer host split manual
and owner-managed paths. No benchmark source edit or new application annotation
was needed. The sorting host now sorts a copy even with the dirty hint.

The observations cover these programs and schedules. The checks use bounded
summaries and structural rules. They cannot establish arbitrary JavaScript
behavior, the meaning of every handler factory, or ownership of arbitrary
objects crossing a foreign boundary. See [package contracts](../../guide/packages.md)
for rebuild requirements and trusted inputs.

## Other checks in this checkout

The [paired checker tests](../../compiler/test/safety.mjs) cover 79 programs,
including printed interfaces, retaining and immediate receivers, explicit
cleanup, event dispatch, identity and reconciliation. The [installation
test](../../compiler/test/contracts.mjs) changes a leaf behind two barrels
and checks both stale and rebuilt graphs. Run these after building the
release CLI and Node addon with `npm --prefix compiler run test:packages`.

The crate comparison agreed with the reference on 1,674 scenarios and
all eight bounds cases passed. The separate 617-probe focused suite parsed
608 inputs and matched the existing exception list, including 38 extra
refusals, 29 syntax restrictions and 40 refusals with another diagnostic.
There were no new entries or checker disagreements. The compiled suite
passed 275 scenarios with five recorded divergences. The streamed SSR and
Chromium hydration suite passed 275. Development and production runtime
tests exercised cleanup, suspended work and surviving parents.

The Solid Primitives suite built 110 modules and exercised installed
consumption, fresh rendering, hydration and cleanup. Isolated builds also
succeeded for Formisch, Kobalte, TanStack Query and TanStack Router using
their existing host inputs. These four were build checks only.
