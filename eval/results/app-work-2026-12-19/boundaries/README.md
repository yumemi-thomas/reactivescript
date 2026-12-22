# Module boundaries and checker cost

These probes explain what changed in the compiler. For independent application authors, time and observable behavior see the [application study](../README.md).

## Moving a helper

[Saved inputs](examples.json.gz) include the source, the original prediction (`want`) and the result of both original checkers (`before`) for each probe. The baseline compiler SHA-256 begins `1760b47f`. Each three-way comparison places the same helper next to its caller, in an imported source module and behind renamed re-exports. The [replay](replay.mjs) compares the set of diagnostic codes from the current Rust compiler and TypeScript reference. It fails on disagreement, a panic or a missing result. The [report](summary.json) includes the unexpected results.

| Measure | Initial | Updated |
| --- | ---: | ---: |
| Same scenario accepted in one placement and refused in another, out of 1,712 | 169 | 0 |
| Refused among 3,512 expected to pass | 1,711 | 51 |
| Accepted among 1,686 expected to fail | 721 | 12 |
| Refused with a different set of codes among the same 1,686 | 298 | 51 |

These are **development experiments**. We designed more probes around the failures we found. They include related variants, some malformed inputs and earlier guesses about what should be legal. There are 5,198 inputs in all and 62 of them do not belong to a complete three-way comparison. Diagnostic sets changed on 2,672 inputs. This is unsuitable as an estimate of error rates in applications.

For example, a local copy of a list could previously be edited after `size(xs)` in one file but failed on import. Conversely, a helper that accepted a structurally typed `push` method could be given reactive data through a record and silently push to a temporary snapshot. The same checker now distinguishes a newly created list from a nested shared element, follows the receiver through a helper, and retains calls that may keep a reference across module boundaries. The tests include queues whose methods happen to have list method names.

### Separating the causes

Several probes used `String` or `Math` before RX supported them. Counting the resulting `UNBOUND` error as successful detection of an unsafe snapshot would be misleading. We repeated those probes against the [intervening build](prior-calculations.json) (`7a69bbc0`) after the numeric changes and before the calculation changes.

| Group | Inputs | Accepted despite predicted error | Refused despite predicted success |
| --- | ---: | ---: | ---: |
| Snapshot initialization or value argument through helpers | 252 | 72 → 6 | 23 → 0 |
| Same with props | 120 | 24 → 0 | 12 → 0 |
| Same with `ref` | 72 | 6 → 0 | 3 → 0 |
| Helpers that answer later | 54 | 15 → 0 | 0 → 0 |
| Fixed bindings and calls | 240 | 15 → 0 | 43 → 6 |

The final checks still separate a synchronous calculation from a setup function. Naming a shared intermediate no longer forces a reactive caller to take a snapshot. A returned closure over a local equation still needs an owner. The result of a read that can suspend is checked at the use through a renamed import.

### Exceptions retained in the data

The 12 acceptances against the original predictions comprise four examples in three placements each.

- A record of calculated fields is now an intended use of plain `fn`.
- A closure that would push to a list is defined but never invoked or stored.
- Two examples select `({ t: x, v: base }).t` and use the result as an initial value or snapshot argument. The expression reads `base` while constructing the record. The selected value is independent of it. These probes do not establish eager dependency tracking for discarded fields.

The 51 refusals comprise 17 examples in three placements each. Some use unsupported syntax, a `catch` away from an `await`, an unavailable global, a setup call in a row, or a writing callback in a computation. Others expose conservative treatment of computed method names, a closure that forwards a list, a queue passed through an identity function, a `peek` inside a helper, or a record that carries a checked failure or a live closure. The last two record shapes keep their live fields and reject a changing value argument. Keeping the original predictions makes all of these visible.

For package installation evidence, the [application replays](../README.md#moving-the-submitted-helpers-into-packages) use built distributions. The [compiler package tests](../../../../compiler/test/packages.mjs) also exercise invalid imports, cleanup, identity, mutation, typed failures and rebuilds. They distinguish separate installs of a JavaScript module even when both share one declaration. The checker relies on the host respecting its declarations and on consistent package resolution by the checker and bundler.

The [JavaScript class exercise](identity.mjs) installs three compiled RX packages and checks a typed catch against a real rejecting host. It then adds a general outer boundary so the mismatched cases can run in Chromium. [All six runs](identity.json) agreed with both checkers and made one request each. An aliased class caught the failure directly, through two renamed re-exports, through a symlink and after deduplication. A class in another package with the same name and a separately installed copy using the same shared declaration both let the failure reach the outer boundary.

## Size and performance

The [compiler and editor report](performance.md) separates instructions, CPU and elapsed time, including initial loading, imports, edits and SDK declaration generation. The [interactive comparison](performance.html) switches between those operations. The optimization cut the selection check by 63.2% and the props check by 91.9% in retired instructions. Across 520 distinct files the total fell 54.7%.

The [export report](size-summary.json) counts UTF-8 bytes of generated export lines, excluding headers and package sidecars. Of 527 frozen project entries, 516 produced signatures at all three stages, each stage with 6,712 exports and 226 diagnostics in total. The other 11 entries are listed with the loader errors. Export text grew from 1,160,291 to 1,545,627 bytes during development. Factoring repeated information reduced it to 1,361,163 bytes, still **17.3%** above the starting point.

We also compared the entire parsed `rxc conform` output before and after the final checker optimizations for the 5,198 probes and 527 project entries. Every comparison matched, including 13,389 module signatures and 2,002 diagnostics. See the [comparison](equivalence.json).

At the initial, pre-optimization and final snapshots the Rust sources under `compiler/src` had 39,434, 40,646 and 41,218 lines. The TypeScript sources under `ref/src` had 17,612, 18,279 and 18,295 lines. These counts include comments and tests in those directories. Compared with the application baseline `f4059d10`, gzip level 9 on the built runtime grew by 540 bytes for `web.js` and 560 bytes for `server.js`. The runtime gains support for sharing local equations during one call and isolating a panic on a calculated field. Version 11 signatures and runtime ABI 4 require rebuilding packages and upgrading the runtime together.

## Reproduce

From this directory, with the repository dependencies and release compiler available, run the commands below. Pass one or more group names to select a subset. `--verbose` lists differences from the initial predictions.

```sh
node replay.mjs --json
node replay.mjs mutations loans getters --verbose
node sizes.mjs --json
node identity.mjs
```

The replay and size scripts take the compiler from `RXC`. The replay expects a matching reference checker. The size script verifies the source entry digests in [the basis](sizes.json.gz). It reads dependencies from the installed project, so build the native ports before comparing signatures. The class exercise takes an optional compiler path as its first argument and needs a built runtime and Playwright Chromium. Historical binaries are identified by content digest and are excluded from this directory.
