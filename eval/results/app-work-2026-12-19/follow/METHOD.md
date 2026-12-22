# Application writing and maintenance follow-up

## Question

On unfamiliar application tasks, which solutions do fresh authors reach on their first check, how long do they take through submission, and how well do those submissions behave? A separate replay checks how known unsuccessful programs fare under the candidate. Replay durations are machine timings only.

## Study design

Four new briefs cover label pricing, a two-clip editor, parallel fares and a parcel reader. Each has an independent maintenance request. Each framework starts maintenance with an idiomatic implementation of the original feature that we validated against the authoring checks. In the parcel task the new requirement includes an incompatible SDK upgrade. The original code works with v1, and maintenance starts with v2 installed. The two RX arms start from byte-identical implementations. The pricing starter uses a local arithmetic helper compatible with both versions.

Use each of the four arms once per task per phase, for 32 fresh contexts in the fixed order in plan.json. Two sessions may overlap. Use Claude Fable 5.2 at medium effort on Claude Personal. No prompt may include another author's work or evidence from the pilot. Use a separate scratch directory per author. Do not open a running author's work. No hidden results go back to authors. Any aborted provider session with no edits and no submitted check can be retried with a new id. Record all exceptions.

Frozen RX is the same baseline as in the field exercise. The candidate contains the previous app changes and subsequent changes to ordinary expressions, calculated helpers, the treatment of snapshots, the checker and the guides. Use React 19.3.1 and Solid 2.0.5 TSX. Use the same native tsrs 7.1.0 strict ES2022 checker, production esbuild and fresh Chromium per schedule. Each arm has installed types, no network, a self-contained brief, and local documentation. RX gets its actual guide tree in each version. React and Solid have short local language cards. This difference and the model's existing familiarity with the stacks are part of the exercise.

The timer starts before reading the brief, guides or source. Allow up to 10 combined checks, aiming for 300 seconds through seal. The only author-facing check includes strict project types, the production build and one public smoke. Suppressions, config or SDK changes, hidden driver access, out-of-scope files, replacing the testing contract or inspection of the harness invalidate the submission. Test every sealed submission from a fresh copy. Independent checks require no further help from the author.

## Outcomes

- First-check success means types, build and public smoke all pass on the first application check. Report failures, repeated checks and first green time. Record advice separately. A green public smoke can still conceal a behavioral failure.
- Measure actual wall time from begin through seal, including every recorded check wait. Also report those waits separately. Use the recorded wall time even when the target is exceeded. Treat a missed time target, unsealed code, failed fresh build, incomplete requested extraction, or any failed withheld schedule as an unsuccessful trial for the 300-second capped score. Assign 300 seconds to each unsuccessful trial, with no imputed repair time. Report actual success and time side by side.
- Score every hidden schedule separately on fresh pages. Check visible values, enabled states, keyboard behavior, linked labels, request payloads and counts, input focus, subscription calls and disposal where specified. Suppressions and extraction requirements are audited by source review. An unavailable build is blocked, never a passing schedule. Report failing behavior even for code that fails strict types if it can be executed.
- Count submitted application bytes and lines before formatting. Count handwritten .d.rx files separately. Report generated draft size and exposure to host trust separately from authored code. For maintenance, count lines added and removed relative to the supplied start, counting a move as deletion plus insertion. For each phase weight tasks equally. Keep all trials, with no early stopping.
- Verify the reference controls and known faulty variants before launching. Record hashes of the harness, briefs, author prompts, references, dependencies, guide trees, compilers and runtime. Freeze pre-trial inputs and no longer edit them. Use separate snapshots for subsequent improvements.

This is a small exploratory exercise with one context per cell and no repair after first seal. It cannot support a population-level claim or the decision thresholds of the earlier proposed 30-task study. The development pilots, historical replays, planted controls and new independent sessions are separate populations.
