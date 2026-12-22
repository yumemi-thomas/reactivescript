# Solid 2.0.6 and Board v2, 20 December 2026

On the **ten identical archived RX submissions** accepted by both toolchains, the fork scored **22** failing schedules and upstream scored **23**. The only difference was RX Opus 2, second-user seed 19. Two more submissions compiled upstream and were refused on the fork. They have no fork score until repaired.

One fresh author per stack and a replay of the complete archived RX and React groups answer different questions. Neither experiment measures human productivity. In particular, a refusal has no runtime score, and several failing schedules can exercise the same defect.

## Release and runtime

The npm `solid-js@2.0.6` gitHead and the release tags for Solid, signals, web and universal all resolve to `f61fcd272b46533530c76d9db920ddfad2047a42`. The compiler package at this same revision is **2.0.5**. The Rust dependency uses the revision directly. For the local build I used a private checkout and left the existing sibling alone. Vitest must see that source outside a `node_modules` directory. Under that directory the unmodified Query suite failed 236 tests with ownership errors. Moving the identical checkout out of it fixed the resolution problem.

* Before removing the S-solid-44 override, the [old expectation](dv22-before.txt) failed only at instant 3. Solid showed `3 9 9 true` as specified. The corrected scenario passes. This checks the outside probe. The old report about a probe inside held content is separate.
* Both upstream reduced guess tests passed, including move-in. The [failed-fetch test](solid-web.txt) failed. The old screen stayed on card 4 through selection and rejection of card 2, so this run did not first display loading and then resurrect the list. Both complete RX runs still showed card 5 twice in Opus 4 seed 11. Retain the full schedule alongside the small repro.
* E-3 now evaluates live bound equations, questions and providers even when their result has no readers. [The request test](requests.mjs) checks read and unread answers, a skipped arm at mount and the later change that starts its request. The interpreter and both compiled emitters start only `probe` at mount, then `skipped` when enabled. S-core-eager exercises a different consequence. An unused record can hold a menu change until a page change settles. Value-function intermediates keep their per-call cache.
* [Checker probes](probes.mjs) cover the shared provider, separate contexts, `peek`, unused equations, nine checked and compiled list replacements, and the two confusing JS idioms observed during authoring. `COUPLED_WRITES` is advice for directly visible shared expressions with independently written sources. It is a local heuristic. It can miss opaque helpers, mixed expressions with snapshots and dependencies through other modules. The updated safety suite separately checks re-exports and printed package signatures. A signature can preserve the effect-cycle refusal without exposing every internal read to AC-1d.

The router's pinned original server test expected the final patch to end at the script. Solid now writes `</body></html>` in that same record. The differential runner checks the exact new suffix on both disposable copies. It still requires a complete template and script. No upstream archive changed. Across both variants Query had 298 passes and two skips per variant, Router had 987 passes and four skips. The Kobalte radio control captures its prior value before a request. Keyboard selection makes automatic activation and multi-select range extension exclusive, as they are in its callers.

## Archived replay

The source and harness are from [upstream 0e0934da](https://github.com/solidjs/reactivescript/tree/0e0934da7fa0977fa9e84d5820472a5109df9ae3/eval/results/round19-board-v2-2026-12-19). The [pin patch](upstream.patch) changes only the dependency manifests, locks and Solid revision in an isolated archive. I verified the lockfiles with clean installs. The replay patch includes the twelve optional native compiler and WASM dependencies missing from the first install. Completing those entries left all previously resolved versions unchanged. No archived author was rerun. First check below means the checker on the submitted source. Original draft iterations and author times cannot be inferred from it.

| Stack | First check | Built | Hidden failures after exclusions | Fuzz | Second-user fuzz | Total scored failures |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| Upstream RX | 12/12 | 12 | 8 | 8 | 10 | 26 |
| Fork RX | 10/12 | 10 | 8 | 7 | 7 | 22 |
| React | 12/12 | 12 | 26 | 15 | 13 | 54 |

All built submissions passed the 26 visible tests. The React authors wrote different apps. Their results describe this particular submission set and cannot isolate a framework effect.

| Archived author group | Upstream RX | Fork RX | React |
| --- | --- | --- | --- |
| Opus 1–6 | 0, 1, 1, 2, 0, 1 | 0, 0, 1, 2, 0, refused | 3, 2, 1, 6, 3, 3 |
| Haiku 1–6 | 3, 6, 2, 1, 4, 5 | 3, 6, refused, 1, 4, 5 | 9, 8, 4, 5, 5, 5 |

The ten paired submissions matched on all fixed and ordinary fuzz failures. Opus 2 limit seed 19 showed card 10 at 0/0 beside 0/1 progress upstream. Three [additional runs](controls/) per toolchain reproduced this upstream every time and on the fork zero times. A [clean replay of the complete pair](controls/replay/) reproduced both reports exactly after removing the elapsed times. Crossing only the runtimes hit the ABI check in both directions. The comparison identifies a stack difference. It does not isolate the compiler from the runtime. Both stacks reproduced the Opus 4 duplicate again.

**Refusals and repairs.** The fork reported `UNGUARDED_SNAPSHOT` in four move handlers in [Haiku 3](scores/fork/board-rx-haiku-3.json) and three handlers reading three lists apiece in [Opus 6](scores/fork/board-rx-opus-6.json). The [guarded copies](repairs/) catch failures and return. They compile and score [2](scores/fork/repaired-h3.json) and [1](scores/fork/repaired.json), matching their respective upstream totals. A silent return is a minimal test repair. A shipping app should show a retry or explain the blocked edit. Those changes do not establish that a snapshot bug occurred on a tested schedule. The separate RX reference in this upstream tree uses an older catch-on-read form. Both compilers refused it with `CATCH_NOT_ON_AWAIT`. React's reference scored zero. Reference apps are excluded from the table.

## Independent author sessions

Three fresh same-model sessions started from separate desks, with no parent history or other submissions, a plain brief, the same 15-command allowance and a target of 15 minutes. Each saw only its own stack and allowed docs. A and C used the respective RX guides at the start of the experiment. React used the upstream React desk. The model had to know which tools and language it was using. The arm labels and other arms' results were withheld. The archived [briefs, prompts, source and command logs](authors/) retain the actual inputs, including the pre-revision guide. Scratch paths have been normalized.

| Author | First command | First 26/26 | Commands | Logged tool time | Raw hidden failures / holds | Scored fixed + fuzz + second-user |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| A, upstream RX | check failed | 2 | 9 | 475.5 s | 4 / 1 | 3 + 1 + 0 = 4 |
| B, React | check passed with a lint warning | 3 | 5 | 84.8 s | 8 / 1 | 7 + 0 + 0 = 7 |
| C, fork RX | check failed | 7 | 7 | 44.1 s | 4 / 1 | 3 + 0 + 0 = 3 |

The shared launch marker was 13:59:44 UTC. First visible passes were recorded at 14:02:48, 14:04:15 and 14:05:44 respectively. The tools logged their own elapsed time. Concurrent browser work, extra author tests and different choices about stopping make these poor measures of author speed. A went on to pass eight additional scenarios. B fixed the hooks warning and reran the tests. C encountered `in`, catch/initial-value order, `Array.isArray` and a nested scoped style. C's final style uses a literal CSS element. The starting guide now demonstrates tagged outcomes, conditional requests and style placement. The checker gives specific alternatives for the two unsupported JS forms. No feature was added.

**The same three timeouts occurred in all arms.** Each author disabled submit on empty input. The hidden tests tried to click the disabled controls. [A controlled rerun](empty.mjs) moved the emptiness guard into the handler, or kept the existing React handler guard, and reran all 45 ordinary hidden tests. All nine formerly blocked clicks passed. A and C each still had the one board-reopen failure excused by the hold probe. B passed all 45. The table keeps the original scores. Decide explicitly whether disabled controls meet the brief before comparing future runs. Test both the absence of a request and the state of the control.

Beyond those timeouts, A's [seed 10](scores/upstream/fresh-a.json) ended with missing cards. B had [overlap and capacity failures](scores/react/fresh-b.json) including a declined move, restore and another user's edit. C had [no fuzz failures](scores/fork/fresh-c.json). With one author per stack, these findings are useful for choosing regressions and guide examples.

**Cross-checks.** The fork refused A's [effect relay](scores/fork/fresh-a.json). Computing the active flag directly then exposed a lost update on the opened list. A functional list write cleared it. The [modified A](scores/fork/cross-a.json) scored 5, including an additional count mismatch. Upstream refused [C's CSS form](scores/upstream/fresh-c.json), then the value helpers with intermediate equations. After removing the style and extracting expression helpers, checking passed but lowering rejected the catch on an awaited source. The [ported copy](repairs/ported-c/main.rx) uses equations and refresh without the retry reset. This changes behavior. It failed five visible tests and scored [41](scores/upstream/ported-c.json). Neither port is an unchanged pair. Keep these compatibility costs separate from the ten exact pairs.

## Reproduction

Use the current working tree, including its uncommitted changes. The run used Node 26.15.1, Playwright 1.64.1 with Chromium 156.0.8078.4 (revision 1248), React 19.2.0, Rust, Python 3 and the installed project prerequisites. Install the harness browser for that Playwright release before replay. The output argument must be a new directory outside this evidence folder.

```sh
E=eval/results/solid206-board-2026-12-20
(cd compiler && cargo build --release --locked --bin rxc)
node "$E/probes.mjs"
node --conditions=browser --conditions=development "$E/requests.mjs"
RX_CRATE=1 node --conditions=browser --conditions=development "$E/requests.mjs"
python3 "$E/summarize.py"
out=$(mktemp -d)
python3 "$E/replay.py" "$out/scores" --jobs 2 --controls
python3 "$E/summarize.py" "$out/scores"
```

For the one differing pair use `--only upstream/board-rx-opus-2 fork/board-rx-opus-2` instead of `--controls`. The script extracts upstream to a temporary directory, applies the patch there, rebuilds its compiler and installs from the lock. Vite dedupes the same installed Solid for both RX arms. Each desk gets a new build. [grade.mjs](grade.mjs) runs 26 visible, 45 hidden, 26 overlap and three limit tests plus 20 ordinary and 20 second-user seeds. The seed generator is state dependent. The same seed can lead to different clicks as the UI changes. As in round 19, ignore the after-leaving family and excuse hidden failures only when the matching hold probe passes. The raw lists, holds, remaining failures, trails and timings are in [scores](scores/). Elapsed milliseconds vary. The first run used concurrent processes, up to five per RX arm and six for React. Lower concurrency is adequate for replay.

The fork build was frozen before the final checker and guide changes. [Rechecking](recheck.txt) compared the final release compiler with that frozen binary for the same desks. For successful compiles every emitted `.mjs` matched byte for byte. Refusals matched by code. Advice is recorded separately. The browser harness reads successful check output from stdout, so it does not measure whether seeing advice helped an author.

To repeat the upstream Solid reductions, extract the three test files from the identified archive into a disposable checkout built at the exact tag. Use a new checkout for this test.

```sh
git ls-remote --tags https://github.com/solidjs/solid.git 'refs/tags/solid-js@2.0.6'
npm view solid-js@2.0.6 gitHead
tmp=$(mktemp -d)
git clone --depth 1 --branch solid-js@2.0.6 https://github.com/solidjs/solid.git "$tmp/solid"
test "$(git -C "$tmp/solid" rev-parse HEAD)" = "$(cat ref/SOLID_NEXT)"
SOLID_NEXT="$tmp/solid" sh ref/scripts/solid-next.sh
round=eval/results/round19-board-v2-2026-12-19
git archive 0e0934da "$round/repro" | tar -xf - -C "$tmp"
cp "$tmp/$round/repro/"*.spec.tsx "$tmp/solid/packages/web/test/"
(cd "$tmp/solid/packages/web" && pnpm exec vitest run test/failed-fetch-brings-back-previous-list.spec.tsx test/guess-hidden-after-*.spec.tsx)
```

The last command currently returns failure for the failed-fetch case. Keep the observed screen in the report when retesting. Preserve the unmodified schedules and repeat the remaining failures on a future Solid candidate before changing application or runtime behavior.

## Verification and remaining work

The port verifier exercises subscription disposal and cleanup callbacks returned from effects, including replacement and owner disposal. After the full pass I refreshed the type fingerprints for the two playback platform records, queue platform and list host against the private Solid installation outside `node_modules`. Their evidence rows were unchanged. The separate audit passed with 428 Solid Primitives and 128 UI SDK rows still lacking evidence after static checks. A first targeted run overlapped audit scratch file removal, so I repeated it after the audit finished.

The [verification record](verification.txt) includes the full project pass, the strict benchmark, the Rust-emitted browser and server runs, and the extra port and editor checks. The recorded Solid divergences remain explicit. A passing runner means its expected outcomes held. The generated handler and extended matrices reported no missed refusals, but they still reject valid programs. The three handler samples counted 63, 417 and 401 wrong refusals, and the four extended samples counted 10, 263, 285 and 272. Those counts match the [earlier fork record](../upstream-2026-12-20/verification.txt). They do not establish general soundness. The safety group took 247 seconds on this run versus 124 in the earlier report. The machine was running other work, so repeat under matched load before drawing performance conclusions.

```sh
RX_VERIFY_JOBS=5 node scripts/verify.mjs full
(cd ref && RX_CRATE=1 node --conditions=browser --conditions=development compile/run.ts)
(cd ref && RX_CRATE=1 node ssr/run.ts)
node ports/audit/test.mjs
RX_WASM="$PWD/compiler/target/wasm32-unknown-unknown/release/reactivescript.wasm" node bench/editor.mjs
(cd tooling/rx-language-server && node ../../scripts/tsrs-probe.cjs "$(node -p 'require("./src/native.js").backend().binary')")
npm --prefix tooling/vscode-rx run build
(cd tooling/vscode-rx && SERVER=dist/server.js node ../rx-language-server/test/run.js)
npm --prefix tooling/tree-sitter-rx test
(cd tooling/tree-sitter-rx && node scripts/parse-all.mjs)
```

The Vite watch and host tests used the [same pinned plugin recipe](../upstream-2026-12-20/README.md#reproduction-on-the-fork) at `27e56eddcf0875da982ac1613b37072684d7f3e3` in a disposable checkout. No plugin change was made.

For a follow-up, reduce the duplicate using the **complete** Opus 4 seed 11 trail, including the later moves and the final settle. Keep the failed-fetch test independent. For the benchmark, first define whether a disabled empty form satisfies the task. Then run more matched authors with the revised guide, and score the original submissions separately from any repairs. Retain explicit counts for compile failures, disabled controls and failures at rest.
