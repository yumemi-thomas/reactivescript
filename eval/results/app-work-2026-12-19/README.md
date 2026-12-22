# Writing and changing applications

19 December 2026 · [Interactive comparison](comparison.html) · [Scores by phase](scores.json) · [Recount](audit.mjs) · [Replay](replay.mjs) · [Compiler and editor measurements](boundaries/performance.md)

**RX needed less application code, but the fresh authors took longer than the React and Solid authors.** The two compiler rounds improved first-check success on new apps from 3/8 to 7/8. Maintenance moved from 6/8 to 5/8. The second round uncovered two ways a routine calculation in a helper file could send the author back to TypeScript. The examples now work in RX. Timing those new programs requires another fresh sample.

Across the three rounds, all 80 submissions passed strict types, production builds and all 400 Chromium schedules, including 320 withheld from the authors. This includes 16 requests to move working logic into another file. The public smoke missed 20 deliberately broken controls. The withheld tests caught all 20. No successful first check hid a failure in these schedules.

The study required **TypeScript strict checking**. RX host trust
is a separate check. The baseline and updated submissions had 19 and 20 unresolved
audit rows respectively. Passing the study does not establish that every generated
declaration would pass `--rx-strict`.

Maintenance first checks went from 2/4 to 3/4 in Field and from 4/4 to 2/4 in Follow-up.
Across the two rounds, failed maintenance checks rose from four to six and retries from
four to seven. Each arm has just four maintenance cells per round, too few to infer a trend.
The two Follow-up misses involved an `as string[]` cast and a pricing helper that hit
`SNAPSHOT_ARGUMENT`, then TS5097 after the author moved it to TypeScript. The current
[editing guide](../../../guide/app.md#everyday-edits) covers the checked return type,
the native calculation and the extensionless bundler import. The original scores stand.

## What was timed

Each cell had a **new Claude Fable 5.2 Medium session** on Claude Personal, with at most two sessions active. These are model sessions. They include time spent by the model reading, editing, using tools and waiting for checks. They do not estimate human typing speed. The clock starts before opening the brief, source or guides and ends when the author seals their code. Provider startup, provisioning and grading after seal are outside that interval.

The author could run a combined check up to ten times. Passing meant strict project types with native tsrs 7.1.0, an ES2022 production build and one public Chromium smoke. A retry is any additional check, including a voluntary one after success. “Wait” is the entire recorded check interval, already included in “Seal”. “Green” is the time through the first passing check. Times are means in seconds. The 300-second capped score equals actual time in every cell.

Authoring starts at an empty mounted app. Maintenance starts from a supplied implementation that passed the original task's full tests, independently of who wrote that task's submission. Both RX arms received identical starters. Components and SDK types were local. Each submission was rebuilt in a fresh directory. Every schedule opened a new page. There were three hidden schedules per authoring cell and five per maintenance cell. They tested displayed values, eligibility, labels, keyboard handling, payloads, request counts, reversal of response order, reorders, subscriptions and disposal as appropriate.

### Two compiler rounds, 64 independent sessions

| Round | Tasks and changes | RX baseline | RX update |
| --- | --- | --- | --- |
| [Field](field/METHOD.md) | Rankings and input identity, swatch search, a subscription with a breaking SDK upgrade, concurrent dispatches | f4059d10 | 5219ebd2 |
| [Follow-up](follow/METHOD.md) | Label pricing and extraction, drafts and history, independent fares and retries, scanning during a command | f4059d10 | f5e77c87 |

These are compiler SHA-256 prefixes. The common baseline already included the work on module boundaries, keyed rows and explicit pure imports. Field added the first application guide, expression continuations, declaration drafts and diagnostics. Follow-up included the subsequent work on standard conversions, numeric functions and synchronous calculations with local equations. Changes between rounds were informed by the previous tasks. Each round used new briefs. The combined figures describe a sequence of versions. The two updates are distinct builds.

| Round | Stack | First check | Failed checks | Retries | Green | Wait | Seal | App lines | App bytes |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Field | RX baseline | 4/8 | 7 | 7 | 28.51 | 0.87 | 32.45 | 294 | 10,348 |
| Field | RX update | 7/8 | 3 | 4 | 21.91 | 0.82 | 27.64 | 264 | 10,039 |
| Field | React | 8/8 | 0 | 0 | 15.94 | 0.47 | 18.32 | 424 | 13,660 |
| Field | Solid | 8/8 | 0 | 0 | 18.93 | 0.37 | 22.14 | 434 | 14,058 |
| Follow-up | RX baseline | 5/8 | 4 | 4 | 19.11 | 0.79 | 22.00 | 317 | 11,562 |
| Follow-up | RX update | 5/8 | 4 | 4 | 18.43 | 0.99 | 20.89 | 274 | 10,043 |
| Follow-up | React | 8/8 | 0 | 0 | 12.07 | 0.42 | 13.59 | 441 | 14,564 |
| Follow-up | Solid | 8/8 | 0 | 1 | 12.85 | 0.45 | 15.28 | 436 | 14,155 |

### Same rounds grouped by task type

| Task | Stack | First check | Failed checks | Retries | Green | Wait | Seal | App lines | App bytes | Maintenance +/− |
| --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Author | RX baseline | 3/8 | 7 | 7 | 25.85 | 0.89 | 29.63 | 315 | 9,916 | — |
| Author | RX updates | 7/8 | 1 | 1 | 20.65 | 0.86 | 25.15 | 263 | 9,113 | — |
| Author | React | 8/8 | 0 | 0 | 14.11 | 0.47 | 15.89 | 513 | 14,321 | — |
| Author | Solid | 8/8 | 0 | 1 | 15.85 | 0.42 | 19.13 | 510 | 13,858 | — |
| Maintain | RX baseline | 6/8 | 4 | 4 | 21.78 | 0.77 | 24.82 | 296 | 11,994 | 155/51 |
| Maintain | RX updates | 5/8 | 6 | 7 | 19.68 | 0.95 | 23.39 | 275 | 10,969 | 129/46 |
| Maintain | React | 8/8 | 0 | 0 | 13.90 | 0.43 | 16.02 | 352 | 13,903 | 193/72 |
| Maintain | Solid | 8/8 | 0 | 0 | 15.93 | 0.41 | 18.30 | 360 | 14,355 | 207/62 |

Application size counts the unformatted submission, including local JavaScript and TypeScript helpers. The maintenance totals include the supplied starter. The change count compares each file to the starter by longest common subsequence, counting a move across files as removal and insertion. The updated RX label-pricing submission used a local TypeScript helper after the checker rejected its RX record. Its code and unverified pure import are included.

**Declaration work shifted.** RX baseline authors wrote four lines of declarations (254 bytes) for two SDKs. Updated RX authors wrote zero. Generated drafts rose from 7,534 to 11,974 bytes and unresolved audit rows from 19 to 20, counted once per submission. The draft is produced by tooling and supplies no evidence that a host is pure, the right action ran, or a release was actually performed. SDK calls were checked against the installed types and exercised by the drivers. The other frameworks have no corresponding RX audit. Their lack of generated RX declarations says nothing about host trust.

| Stack | Before first check | After failed checks | After passing checks | Check waits | Last check to seal | Total |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| RX baseline | 18.83 | 4.16 | 0.00 | 0.83 | 3.42 | 27.23 |
| RX updates | 17.15 | 2.15 | 0.44 | 0.90 | 3.62 | 24.27 |
| React | 13.56 | 0.00 | 0.00 | 0.45 | 1.95 | 15.96 |
| Solid | 15.50 | 0.00 | 0.35 | 0.41 | 2.45 | 18.71 |

Times are rounded independently. “After” covers the interval until another check starts. The gap predates the first compile. Even removing all RX check waits leaves 23.37 seconds through seal for the updates.

### Starting guide, 16 further sessions

Both RX arms used compiler e85f490f with the same tools and runtime. [This round](start/METHOD.md) changed the guide tree and directed the author to a different starting page. The prior overview had 2,922 words. The revised application page had 888, including a complete tag editor. The React and Solid cards had 190 and 189 words. The exercises involved splitting a grant, extracting and changing the formula, loading an article and its credit in sequence, then making one read independently retryable.

| Stack and starting page | First check | Failed checks | Retries | Green | Wait | Seal | App lines | App bytes | Maintenance +/− |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| RX overview | 3/4 | 1 | 2 | 25.41 | 4.59 | 34.52 | 143 | 6,209 | 37/14 |
| RX app guide | 3/4 | 1 | 1 | 16.66 | 1.88 | 21.41 | 138 | 6,139 | 30/14 |
| React | 4/4 | 0 | 1 | 14.67 | 1.27 | 19.80 | 255 | 9,122 | 84/20 |
| Solid | 4/4 | 0 | 0 | 14.70 | 1.14 | 18.68 | 240 | 8,747 | 61/15 |

Every authoring check passed first try. Both RX maintenance misses involved the edition switch task. Each RX arm generated 2,797 draft bytes with six unresolved audit rows and no handwritten declarations. Machine load and check waits varied substantially. This is too small a sample to attribute the time difference to guide length.

## What failed before submission

The [first-draft checks on the original builds](first-original.json) cover every case where the final source differed. The other first drafts are byte-identical to their graded submissions. The original binaries, guide trees, harness and other manifest files were checked by digest before rerunning changed drafts. All four authors who edited after an initially successful check had already passed every hidden schedule. No hidden test feedback was given.

- On the actual RX builds, **27/40** first checks passed. Of 200 possible schedules, 58 were blocked by failed builds, 138 passed and four failed. A pricing app used `Number.isInteger` before it was supported. Its type check failed and the executable also failed the public test and three withheld cases. A separate first draft built and passed all schedules but used `toSorted` with ES2022 types.
- React and Solid each passed **20/20** first checks and 100 first-draft schedules. These numbers include the guide round.
- After sealing, replaying both archive maintenance submissions against the earlier compiler 66dd5646 exposed [six hidden failures](pending-before.json). The old build passed both public smokes. An equation that named a pending probe could hold the article title until its credit arrived. The updated probe now reads the requested place directly. Neither the write schedule nor the division into instants changed. Both submissions passed all six schedules each on the version actually used. These counterfactual failures are separate from the timed outcomes.

## Unchanged programs on the current checkout

[Machine replay](replayed.json) uses the recorded RX drafts and current compiler, runtime and type checker. It includes no author time. The changes were informed by these tasks, so replay cannot measure first-attempt success by a fresh author.

- **34/40 first drafts** passed unchanged. Of 200 possible schedules, 178 ran and passed, and 22 were blocked by the compiler. Ten of the 178 ran on two builds that still failed the ES2022 type check. All 40 sealed RX apps passed all 200 schedules.
- The seven newly passing first drafts cover multiline operators, contextual names, a shared local calculation in an imported helper, arithmetic and conversions, integer checks and a helper returning several fields. The record-returning version builds entirely in RX. The original author had fallen back to a separate TypeScript helper.
- Two remaining drafts use `toSorted` where the ES2022 library lacks it. Two need a typed result for an empty list or an effect around a subscription. Two need to change a held toggle to a functional write or handle an awaited failure without a promise callback. The [six explicit repairs](repairs.json) passed [all 32 schedules](repaired.json). These are manual follow-up edits. No failures have been removed from the first-draft scores.

### Moving the submitted helpers into packages

[Package replay](packages.json) took the first and final versions of the eight RX maintenance submissions with an extracted native module, counting an identical pair once. Those ten distinct revisions include a ranking calculation, a dispatch component, label pricing and grant allocation. The replay leaves the helper unchanged, runs `rxc build --lib` and installs only the package manifest and `dist`. It replaces the relative import in the app with either a direct package import or an import through two separately built packages that rename and restore the exported names, including types. All placements share the same runtime peers.

- Nine revisions built unchanged. **All 18 app builds passed all 108 schedules**, 90 of them private. That includes every sealed revision with an RX extraction.
- The remaining first draft used `toSorted` under ES2022. It failed the package build with TS2550, the same problem as in source. The [same repair](packageRepairs.json) used for its local import passed both placements and all 12 schedules.
- These are relocations of submitted code after sealing. The test measures neither packaging time nor the productivity of a new library author. The [boundary probes](boundaries/README.md) cover checker disagreements, unexpected refusals and the cost of the changes.

## Reproduce and audit

Run from this directory. The recount uses Node and the included logs alone.

```sh
node audit.mjs
node audit.mjs combined
node audit.mjs --trials --json
node audit.mjs follow --json
```

The [field](field/plan.json), [follow-up](follow/plan.json) and [guide](start/plan.json) orders pair each brief with each framework once in each phase. Plans contain the exact assignment prompts. Each directory has a pre-trial method, plan, manifest of input hashes, compressed input snapshot, immutable source and event logs in `trials.jsonl`, and independent grades of reference and planted controls in `controls.jsonl`. Inputs include the public briefs, private schedules, SDK fixtures, author-facing checks, reference solutions, guide files and lockfile. Each task has one faulty authoring control and one faulty maintenance control. Filenames in the logs are relative. Executables and installed dependencies are excluded. The recount verifies orders, captured inputs, source hashes, starting code, check accounting, extraction, independent grades and the detection of planted faults. It does not rebuild previous compiler binaries.

For a live replay, first build the project with the repository's dependencies, release `rxc`, runtime, native tsrs and Playwright Chromium. The command runs participant code and the archived drivers in temporary projects, cleans those projects on exit and fails on any regression in a sealed submission. `RXC` can select a compatible compiler. Filtering by a trial ID also works.

```sh
node replay.mjs --json
node replay.mjs --repairs --json
node replay.mjs --packages --json
node replay.mjs --packages --repairs --json
node replay.mjs work-31aa42 --verbose
```

One context per cell, limited SDKs, short tasks, fixed rotation, uneven guide sizes and prior familiarity all constrain interpretation. These cells were not a blind language comparison. They do not meet the earlier proposed 30-task decision threshold. Development probes, older pilot sessions and their replays are excluded. Real services, long-running use and the business correctness of untested cases remain outside the schedules.
