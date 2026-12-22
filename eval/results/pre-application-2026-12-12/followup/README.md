# Pre-application audit: fixes and follow-up (2026-12-12)

This is the implementation response to [the audit](../README.md). The work is uncommitted in the shared checkout,
alongside the existing uncommitted work, which was left as it was. Nothing was staged, committed, pushed or published.

The [async safety follow-up](ASYNC-2026-12-13.md) covers pending view reads, callback results across packages and the remaining benchmark failures.

## Findings and what changed

### A1 · A callback outlives its owner (fixed)

O-3 followed a closure only where it was stored directly. It now also follows a closure handed to something that
keeps it (03 O-4a, previously listed as a known gap):

- **Kept parameters.** A parameter of an action, a fn or a closure is *kept* when its body stores it, or passes it to
  a parameter that is kept. This is solved as a fixpoint with the existing prop retention (`retained()`), so chains,
  forwarding actions, wrappers and named closures are covered. A call that passes a closure there is checked against
  the regions the closure captures: `REGION_ESCAPE` (rule O-4a), naming the call and the captured name.
- **Handler props.** A component that calls a prop with a closure over its own names *lends* that argument. A
  function passed for the prop that keeps it is refused, including through a middle component that forwards the prop,
  a destructured prop, and a component action passed down.
- **Instances.** An instance's action records what it keeps within the instance (`keeps`) and beyond it (`escapes`),
  so a registry made in the same branch is accepted and a leaky one is refused.
- **Across modules and packages.** Signature rows carry `keeps([i])` on actions and fns and `lends({"field":[i]})` on
  components (09 MO-3), so re-exports, barrels, `.d.rx` files and installed packages built by `rxc build --lib`
  carry the facts. rx-tsc reports the same errors (WASM rebuilt).
- **Named local actions and fns (found during follow-up).** A row's declared `action bump()` or `fn current() => hits`
  had no captures at all, so storing it directly (`stash := [...stash, bump]`) was accepted by both checkers, as was
  passing it to an action that keeps it. Local actions, and local fns without state, now capture what they name.

Scenario [S-region-10](../../../../scenarios/S-region-10.md) has 21 programs: every audit shape (local, forwarding,
wrapper, named closure, cross-module, barrel, `.d.rx`, handler prop inline/named/forwarded, component action, imported
lender, destructured prop, instance registry, leaky instance, named action, named fn) plus controls. The probe's
lifetime/handler/across/package files are all `REGION_ESCAPE` in Rust and the reference. The safe file is accepted.

### A2 · Vite returned stale code after a same-mtime edit (fixed)

`compiler/vite.mjs` now keys its caches on content stamps: stat and lstat fields (mtime, ctime, size, inode,
device) plus a SHA-256 of the content. A file whose stamp is within 3 s of its last change is always re-read
(racy-git rule). Stamps are taken before compiling. Dependency, declaration and host scans use the same stamps.
[`compiler/test/vite-cache.mjs`](../../../../compiler/test/vite-cache.mjs) compares warm and fresh plugins over
13 cases, including edits with a preserved mtime and a package symlink retargeted between identical
entry files. The extra control exposed stale dependencies with identical entry text. Recording the resolved
path alongside the digest fixes that case. All 13 pass.

### A3 · build-lib left removed entries in the package (fixed)

`compiler/build-lib.mjs` (embedded in `rxc build --lib`) records what it wrote in `dist/.rx-build.json` and removes
outputs it owns that the current build did not write. The manifest records SHA-256 hashes. A modified obsolete output or a symlink in
an output path stops the build. A first build without a manifest preserves untracked files,
including legacy outputs. The builder prunes directories it empties.
[`compiler/test/build-lib.mjs`](../../../../compiler/test/build-lib.mjs) runs both builders, Node and `rxc build --lib`,
and passes 28/28 after independent review. The probe's pack list no longer contains the removed entry.

### A4 · A cached query reads an input missing from its key (fixed, general words)

Two declaration words, not tied to a library (09 MO-10l): `key T` marks the arguments, or record fields, that
identify cached work. `keyed` before a function type marks the work cached under them. At each call, every reactive
input the keyed callback reads must also be read by a `key` argument. Inputs are sources, props or their fields,
contexts, and opaque values such as parameters, rows and JS results. Equations, locals, closures and local fns are
seen through. `KEY_MISSES_INPUT` names any input the key misses. `keyed` without a `key` is refused when the
declaration is read. The words are stripped before TypeScript sees the declaration.

- The bench `query-mutation` declaration now says `queryKey: key unknown[]; queryFn: keyed tracked () => Promise<any>`,
  and its bad variant is caught by both checkers (the browser stale-data check remains as the `orSafe` drive).
- A second, unrelated host: [S-module-59](../../../../scenarios/S-module-59.md) declares a memo helper (`remember`,
  `cache`, `twice`), with accepted controls and four refusals (a constant key, a key that misses an input read
  through an equation, a context, a closure).
- The overlay boundary check compared `unknown[]` with TanStack's `TQueryKey & {}` and failed, since no type is
  assignable to a bare type parameter. `tooling/rx-language-server/src/boundary.js` now checks a field typed by a
  type parameter against the parameter's constraint (`ReadonlyArray<unknown>`). TypeScript still checks the call.

Independent review added coverage for options reached through local aliases, local helper parameters,
and distinct fields of the same source. Both checkers now resolve named options in the defining scope,
exclude the helper’s own parameters and distinguish direct reads of sibling source fields. This is a
dependency check. It cannot prove that a computed key uniquely identifies every possible input.

### B1 · Snapshot checker disagreement (fixed)

The reference had no R-8 check, so `UNGUARDED_SNAPSHOT` was Rust-only (spec/04 said so). The check is ported to
`ref/src/check.ts` (`snapshotGuards`, same order, same message). [S-guard-snapshot](../../../../scenarios/S-guard-snapshot.md)
holds the audit fixture as a refusal, a handler outside both regions as a refusal, and three safe controls: value
read in the region content (the program, with frames in every runner), `disabled` reading the value, and
`-> []` with `try`. The probe now reports `UNGUARDED_SNAPSHOT` in both checkers.

### B2 · Identical calls on one line (fixed)

The checkers deduplicated diagnostics by code, line and message. Call sites now report through `err_site`
(Rust, by span) and `errAt` (reference, by node). The same message at two sites on one line is two diagnostics, and
one site reported twice is still one. Sites with name spans (`NOT_EXPORTED`, `UNBOUND`) and write statements keep the
old deduplication. The probe gives 2 diagnostics for 2 edits. The LSP test (`tooling/rx-language-server/test/run.js`)
opens two identical `onClick={commit()}` on one line. It checks that each code action pairs one fix with its own
diagnostic, and that fixing one leaves the other with its fix. A Rust unit test checks the spans.

### B3 · Duplicate dynamic keys (fixed: development warning)

Decision: in a development build (Solid's `DEV`) the runtime scans for repeated keys and warns
`DUPLICATE_KEY (06 ST-4d): rows holds two rows with id 1 …`. It scans a keyed source's seed and every value
written to it, a keyed equation's value, and a keyed question's answer. A production build has no scan, and program
behaviour does not change. 06 ST-4d, 99, the guide and the bench note are updated. The bench's `known` exception is
removed because the variant now passes. `runtime/test.mjs` checks that insertion, reordering and deletion stay quiet,
that writes, values and keyed equations warn, and that production stays silent.

Row identity: while checking this, the **oracle** was found to replace a keyed `:=` source whole on a root write,
where the runtime reconciles by key (ST-4a). Rows lost their regions in the oracle only. `ref/oracle/lower.ts` now
reconciles by key. [S-store-keyed-reorder](../../../../scenarios/S-store-keyed-reorder.md) checks the regions through a
reorder, a replacement and an insertion in every runner. Without the fix the oracle fails it (control run).

### B4 · Silent text hydration mismatch (documented limit, unchanged)

No change. Solid adopts the server's text without comparing it. A comparison per text node would have to hook
Solid's `insert` during hydration and would cost on every node. The bench keeps its browser comparison (`hydrate`
drive). `pure` stays the author's assertion (10 SV-7c).

### B5 · Kobalte untracked read warning (upstream)

[kobalte-select-plain](kobalte-select-plain/README.md) is the same app in plain Solid JSX, on the same pins and with
the same interactions. Plain Solid warns `STRICT_READ_UNTRACKED` after the list grows, as the RX app does. Plain
Solid also warns `EFFECT_WRITES_OWN_SOURCE` and `EFFECT_RELAY_TEAR` before that, and the RX app does not. The cause
is Kobalte's selection effect, not the compiler. The task's `known` entry now cites the reproduction. The warning
stays visible.

### B6 · Five recorded frame differences (rechecked, preserved)

Rechecked on Solid 2.0.3 (`next @ 99db9bc`). The oracle and compiled runners each still record S-solid-27 (1),
S-solid-44 (1), S-solid-49 (2) and S-solid-50 (1). Intended and observed frames are both preserved.

### Strict benchmark

- A4 now passes, with types kept and the bad variant caught.
- `duplicate-keys` is fully green, and its `known` entry was removed.
- **Word gate (not changed; needs your decision).** `query-mutation` needs 31 hand-written words against a
  scorecard of 26. Four words are the new `key`/`keyed` contract. The remaining one, and the
  `sequential-awaits` 0 → 3, come from earlier uncommitted work: `handler` on `mutationFn` with `Promise` results,
  and `pure` on three fixture reads. Each word adds checked contract information, per bench/README's rationale.
  `scorecard.json` was not edited. The `query-forward` declaration was put back to its earlier state, since none of
  its variants needs the new words.

## Changed files (this session, compared with the checkout before it)

Compiler: `compiler/src/check.rs` (O-4a keeps/lends/instances, named captures, MO-10l, `err_site`, unit test),
`parse.rs` (`key`/`keyed`), `signature.rs` (`keeps`/`lends` rows), `value.rs` (`keeps`/`escapes`),
`compiler/vite.mjs` (content stamps), `compiler/build-lib.mjs` (manifest and removal), new
`compiler/test/vite-cache.mjs`, `compiler/test/build-lib.mjs`.
Reference: `ref/src/check.ts` (O-4a mirror, MO-10l, R-8 `snapshotGuards`, `errAt`, named captures), `parse.ts`,
`signature.ts`, `value.ts`, `ref/oracle/lower.ts` (keyed root write), runtime sources `ref/compile/rt.ts`,
`rt-web.ts`, `rt-server.ts` (development duplicate-key warning). Runtime test: `runtime/test.mjs`.
Editor: `tooling/rx-language-server/src/boundary.js` (constraint of a type parameter),
`tooling/rx-language-server/test/run.js` (B2).
Bench: `bench/tasks/query-mutation/src/rx-types/@tanstack/solid-query.d.rx`, `bench/tasks/duplicate-keys/task.mjs`,
`bench/tasks/kobalte-select/task.mjs`.
Scenarios (new): `S-region-10`, `S-module-59`, `S-guard-snapshot`, `S-store-keyed-reorder`.
Docs: `spec/03-regions.md` (O-4a), `spec/04-rows.md` (R-8 in both), `spec/06-stores.md` (ST-4d),
`spec/09-modules.md` (MO-3 rows, MO-10l), `spec/99-diagnostics.md`, `guide/diagnostics.md` (`KEY_MISSES_INPUT`
section at the end, O-4a note under `REGION_ESCAPE`, `DUPLICATE_KEY`). CI: `.github/workflows/suites.yml` runs the two
new compiler tests. Example: `examples/query/query.d.rx` (`handler` on `mutationFn`). This folder.

## Checks

All of these ran after the last code change. The native, Node-API and WASM builds and the runtime were rebuilt first.

| check | result |
| ----- | ------ |
| `cargo test --release` | all pass (including `identical_calls_on_one_line_are_two_diagnostics` and the diagnostics page) |
| ref `typecheck` / `npm test` | clean / 234 scenarios pass |
| ref `oracle` / `compiled` / `ssr` | 218 / 218 / 218 pass; 5 recorded divergences each (B6), unchanged |
| ref `types` | 301 pass |
| ref `crate` default, `--spa`, `--whole-program`, `--editor` | 1013/1013 each |
| ref `crate --lower` / `--project` | 322/322 / 412/412 |
| `compiler/test` node, vite-cache, build-lib, drafts, ssr-held, vite-gate, vite-types, vite, ssr-router, packages, confined | all pass (vite 28/0, confined 53/0) |
| `compiler/test` vite-watch, vite-hosts | Local plugin lacks the required front-end hooks. Watch exited 2. Hosts failed with that plugin on the resolver cases. |
| `runtime/test.mjs` | pass, including the three new duplicate-key checks |
| language server `npm test` | pass (run.js 39/0, including B2) |
| `bench/run.mjs --check --strict` (RX_NO_CACHE=1) | 2 gate problems, both word counts (query-mutation 31/26, sequential-awaits 3/0; see above); failing checks are only B4 and B5, both with `known` reasons |
| `bench/editor.mjs` | pass |
| ports: solid-primitives, ui-sdk, audit `test.mjs` | pass, run on clones under the scratchpad so the shared `ports/` tree is untouched (the initial run found 8 legacy `*-platform.js` outputs in solid-primitives `dist`. The revised builder preserves legacy files without a prior manifest) |
| port sources, all 1,092 `.rx` files, rxc before and after | no new diagnostic, except one scratch file (`solid-primitives/.cache/original-spring.rx`): two `keys(…)` calls on one line, now two diagnostics (B2) |
| `probe.mjs` | every A and B probe reports the fixed behaviour; the browser fixture is now refused at compile time (O-4a) |

A fixture was fixed along the way. `compiler/test/vite.mjs`'s `query` build failed before this session too: a
pre-session `rxc` gave the same `IO_IN_REACTIVE`. The earlier uncommitted callback rule requires `handler` on
`mutationFn`, which the bench declaration already had. `examples/query/query.d.rx` now has it too.

## Callback follow-up on 2026-12-13

[Local relays and direct returns](../../../../scenarios/S-region-11.md) now distinguish calls to the
same helper with different receivers. A callback sent to a storage action cannot outlive the state it
captures. Another invocation with an immediate receiver remains valid. A direct return of a fixed value
parameter no longer marks every invocation of the helper as retaining its argument.

[JS retention declarations](../../../../scenarios/S-region-12.md) add `keeps(read)` to a host
function signature. A separate consumer checked with `rx-tsc` rejected a closure over local state
through an alias and accepted the same code returning a constant. Unknown, duplicate and empty names
are rejected. The host author supplies this contract.

After these changes the reference suite, reference type check, Rust tests, Node and package tests passed.
Compiler agreement was 1,024/1,024 in default, SPA, whole-program and editor modes. Lowering agreed on
324/324 and type projection on 414/414. Tree-sitter passed 75/75. The new local relay scenario also passed
the type, oracle, compiled and SSR runners. The earlier benchmark and port numbers above predate this pass.

## Readiness round on 2026-12-13

This round took every finding still open after the two passes above, fixed what the compiler and tools can fix,
reduced the rest to reproductions, and reran the suites. Like the earlier work, it is uncommitted.

### Callback lifetimes (fixed: O-4b, relays)

Probes in both checkers before the change (each a small program with the closure over a branch's state):

| Shape | Before | After |
| ----- | ------ | ----- |
| an imported relay (`relay(register, () => n)`, `relay` in another module) | accepted | `REGION_ESCAPE` (O-4b) |
| two relays through a barrel (`twice` calls `relay`) | accepted | refused |
| a relay in a printed `.d.rx` row or a package built by `rxc build --lib` | accepted | refused |
| a JS host relay (`relays(send(read))`) to a JS host keeper (`keeps(read)`) | accepted | refused |
| a local relay two levels deep | accepted | refused |
| a relay whose argument is imported (`relay(importedRegister, …)`) | accepted | refused |
| a local fn that declares state, stored outward or passed to a keeper | accepted | refused |
| a component that hands its own prop to a relay (`relay(props.onRead, () => k)`), given a keeper | accepted | refused |
| an alias, a returned keeper (`pick()(…)`), a returned closure (`later(…)`), a record field (`box(…).f`) | refused | refused |
| controls: a receiver that only calls the closure, a closure over nothing, a stateful fn kept in its own branch | accepted | accepted |

Design (03 O-4b, 09 MO-3): a relay records, per position, which of its parameters it calls with what
(`(r, p, a)`). The facts are solved with the existing O-4a fixpoint, so they travel through any number of relays.
At the call that supplies the receiver, the argument is checked as a direct call to that receiver would be. A receiver
that is a prop lends the argument, as a direct prop call does. The facts cross modules in signature rows
(`action relay(send, read) relays([[0,0,1]])`), barrels and built packages. A host writes `relays(send(read))`
(`_` skips a position). Both parsers refuse unknown, self, repeated and empty relays with the same O-4b messages (Rust
unit test `a_relay_names_its_receiver_and_the_parameters_it_hands_it`). Tree-sitter parses the clause (76/76 with a
new corpus case). rx-tsc reports the same errors from the rebuilt WASM. A local fn that declares state now captures
what its declarations and result name (the earlier rule skipped such fns). Nothing is library-specific.

Scenario [S-region-13](../../../../scenarios/S-region-13.md): a program with the controls (a child component relays
a closure over its own state to a prop that only calls it), and 13 rejected variants. It passes the reference,
oracle, compiled, SSR and types runners and every crate mode. Over the 684 `.rx` sources in `ports/`,
`bench/tasks/` and `examples/`, `rxc check` reports no `REGION_ESCAPE`, before or after.

**JS retention (now checked at run time).** The compiler still trusts a host's `.d.rx`: it cannot see JS that keeps
a callback without saying so. `rx-verify` now checks retention whenever it runs a probe. After the call it drops the
arguments, disposes the owner, collects garbage and checks a `WeakRef` to each callback passed directly. A callback
still reachable is a mismatch unless the row declares `keeps(cb)`. `tooling/rx-language-server/test/verify.js` has
six cases (a registry that keeps, the same declared `keeps`, a call that does not keep, a scoped listener released by
`onCleanup`, an unscoped `setInterval` that keeps, and the exit status). 69/0.

### Cache checking (A4 follow-up)

`rx-declare` now drafts the data field that identifies cached work: an input record's field whose type is a type
parameter that a sibling callback receives (`queryKey: readonly unknown[]` beside `queryFn`). It adds a TODO to mark
it `key` and the callback `keyed` (MO-10l). A promise of a mapped type (`Promise<{ -readonly [P in keyof T]: … }>`)
is drafted `Promise<unknown>`, where the draft had listed array methods. `test/overlay.js` covers both. The check itself
is unchanged: it checks what declarations say.

### Strict benchmark words

Words are counted against the draft (bench/README). `query-mutation` costs 29 words against a scorecard of 26
(31 in the pass above): the draft now carries `queryKey`, and the 3 words left over are exactly the new contract,
`key` and `keyed` (A4) and `handler` on `mutationFn` (the callback rule). The draft cannot assert them. `sequential-awaits`
still costs 3 (`pure` on three fixture reads) against 0, and the draft's `all` costs nothing now. The three `pure`
words are the author's claim that the reads change nothing, which no type can supply. A source snapshot of HEAD built
here also misses `ASYNC_WATERFALL` without them, so the scorecard's 0 words go with 2 of 3 bad variants caught.
Whether to accept these words is your decision.

The first strict run of this round also showed `router-data` at 25 words against 22. The new key-field draft had
drafted `path` on one of `defineRoute`'s two overloads, which made them disagree, so the overlay dropped the row. A key
field is data, not a calling convention: overloads that differ only by one are now drafted without key fields
(`test/overlay.js` has a `route` case for it; without the fallback the row is dropped). `router-data` is back to 22.
`scorecard.json` was not edited.

### Vite watch and host integration (validated with the compatible plugin)

The earlier failures came from the local plugin. The front end needs a Solid plugin with `Frontend.buildStart` and
`context.resolve`. These exist on the unreleased `frontend-resolve` branch of `@solidjs/vite-plugin` (3.0.1 +
`47b3c12`, `27e56ed`, checkout at `rx-merge.noindex/solid-vite-plugin`). With it, `compiler/test/vite-watch.mjs`
passes 7 checks (a type error in a watch rebuild fails it and the fix rebuilds; a `.d.rx` created later is read by
the next rebuild and by the dev server without a restart). `vite-hosts.mjs` passes 6 checks. `vite.mjs` passes
28/0, and `vite-types.mjs` passes. Not validated: browser hot module replacement of `.rx` modules, and automatic
rebuilds of linked dependencies after a contract change. Release of the plugin branch is the external blocker.

### B4 · Hydration text mismatch (reproduced in plain Solid: upstream)

[hydration-text-plain](hydration-text-plain/README.md) reduces the bench's bad variant to plain Solid 2.0.3 with no
RX and no compiler. The page keeps the server's text after hydration with an empty console. A development-only
patch at the two adoption points in `@solidjs/web` (`insertExpression`, `normalize`) warns and shows the client's
text. That change belongs in Solid. The bench keeps its browser comparison and the `known` entry, which now cites
the reproduction.

### B5 · Kobalte warning (cause found, upstream patch proposed)

[kobalte-select-plain](kobalte-select-plain/README.md): Kobalte's `SelectBase` effect calls
`selectionManager.setSelectedKeys` in its callback, which reads `selectionMode()` and the collection. Wrapping that
call in `untrack` (as the two reads before it are) removes `STRICT_READ_UNTRACKED` in the plain app
(`KOBALTE_PATCH=1`), and selection is unchanged (`picked: Cherry`). The unpatched control from source still warns.
The fix belongs in Kobalte 2.0.0-alpha.4. The bench `known` entry cites it.

### B6 · Five frame differences (upstream rulings, not built)

Solid's own rulings suite on the pin (`solid-next/packages/web`, `npx vitest run test/async-gen/rulings`) gives
76 passed and 5 expected failures: S-44, S-45 (leaf and memo), S-49 and S-50, which Solid marks ruled but not
built (`it.fails`). RX's five recorded frames are S-44, S-49 (2), S-50 and S-27's variant of the S-49/S-50 class.
They are upstream. RX records the intended and observed frames and will pass when Solid builds the rulings.

### Port verification

rx-verify's runner changed, so every port record was stale (`runner changed`). All 33 were re-recorded on a clone
(`cp -c`, symlinks relinked to the clone): only the runner hash changed, and every row kept its status. The 15
callbacks that probes pass directly (7 hosts) are all collected once their owner is gone, so those probes showed no undeclared
retention. They do not cover all callback positions or code paths. `ports/audit/test.mjs` passes on the clone. The records were copied into `ports/*/src/`, with the
originals saved under the session scratchpad. The totals are unchanged: 65 runtime, 208 static binding, 9 static
purity, 625 open (842 open runtime-only). See [ports/audit/README.md](../../../../ports/audit/README.md).

The 625 open rows need more evidence, not compiler changes: 404 lifecycle rows need probes with a fixture
per host (owner, cleanup, async completion), 196 purity rows are beyond the static subset (calls, destructuring,
non-literal captures), and 25 binding rows need their exports resolved.
Retention evidence covers callbacks passed directly when the verifier can run garbage collection.

### Deployment evidence (measured locally)

[deploy-soak](deploy-soak/README.md) serves the production build of `examples/start` (TanStack Start, `.rx` routes)
on this machine:

- 10,000 server renders in five rounds of 2,000 with up to 32 concurrent requests and 0 errors. Latency was p50 about 205 ms and p99 about 218 ms, of which 200 ms is
  the app's fake backend.
- The server heap after GC stayed flat at 19.0–19.2 MB over 5 rounds. 400 aborted requests were handled.
- 300 client navigations ran in one document with no console warning, constant DOM nodes (94–102) and listeners (19).
- The client heap grows about 2 KB per navigation. Heap snapshots attribute that to V8 compiled code and Chromium's
  performance timeline, and to no application object.

It is not a deployment: one app, one machine, Chromium only, minutes not days, no network or hosting.

### Changed files (this round)

Compiler: `compiler/src/check.rs` (relay facts and checks, `lend` for a prop receiver, captures of stateful local
fns), `parse.rs` (`relays(…)`, unit test), `signature.rs` (`relays([[r,p,a]])` rows). Reference: `ref/src/check.ts`,
`parse.ts`, `signature.ts` (the same). Tree-sitter: `grammar.js`, the generated parser, a corpus case and the
highlight query. Language server: `src/declare.js` (key field draft, mapped promise payload), `src/verify-place.js`
and `bin/verify.js` (retention check), `test/verify.js`, `test/overlay.js`, `README.md`. Scenario: `S-region-13`
(new). Docs: `spec/03-regions.md` (O-4b), `spec/09-modules.md`, `spec/99-diagnostics.md`, `guide/diagnostics.md`.
Bench: the `known` text of `ssr-divergence` and `kobalte-select`. Ports: the 33 `*.verified.json` records (re-recorded)
and `ports/audit/README.md`. This folder: `hydration-text-plain/` (new), `kobalte-select-plain/` (`vite.config.mjs`,
README), `deploy-soak/` (new), this README.

### Checks (after the last code change)

The native, Node-API and WASM builds were rebuilt after the last compiler change.

| check | result |
| ----- | ------ |
| ref `crate` default, `--spa`, `--whole-program`, `--editor` | 1038/1038 each |
| ref `crate --lower` / `--project` | 325/325 / 415/415 |
| `cargo test --release` | all pass (40 unit, including the relay parser test; cli; diagnostics page) |
| ref `typecheck` / `npm test` | clean / exit 0, no failure |
| ref `oracle` / `compiled` / `ssr` / `types` | 221 / 221 / 221 pass, 5 recorded divergences each (B6) / 304 pass (full suites before the prop-relay change; S-region-13 rerun in all four after it) |
| Tree-sitter | 76/76 |
| language server `npm test` | exit 0 (verify.js 69/0, declare.js 29/0, generate.js 49/0, overlay.js with the new cases), rerun after the last `declare.js` fix |
| `compiler/test` node, build-lib, confined, drafts, formisch, kobalte, packages, ssr-held, ssr-router, start, vite-cache, vite-gate, vite-types | all pass (before the prop-relay change) |
| `compiler/test` vite, vite-hosts, vite-watch with `SOLID_VITE_PLUGIN` = the compatible branch | all pass |
| `runtime/test.mjs` | pass |
| ports `audit/test.mjs` on a clone, with re-recorded evidence | pass |
| `probe.mjs` | every A and B probe reports the fixed behaviour |
| `bench/run.mjs --check --strict` (RX_NO_CACHE=1) | 2 gate problems, both word counts (query-mutation 29/26, sequential-awaits 3/0; see above); the only failing checks are B4 (`ssr-divergence` bad variant runs silently) and B5 (`kobalte-select` warning), both with `known` reasons |
| `bench/editor.mjs` | pass (1,051 modules: cold 148 ms median, an edit 31–32 ms) |

## Independent review of the readiness round

Two additional failures were reproduced and corrected in both checkers.

- [S-region-14](../../../../scenarios/S-region-14.md) covers a relay passing a stateful instance.
  Each pass previously created another lifetime marker, so analysis never finished. The marker now
  remains stable for the factory in that scope. Both the valid program and the invalid unbound call
  timed out before this change. The former now passes and the latter reports INSTANTIATION_NOT_BOUND.
- [S-region-13](../../../../scenarios/S-region-13.md) covers an imported relay and a receiver accessed
  through immutable aliases. The installed package test also checks the safe and unsafe cases through
  the barrel of a packed library.

The revised compiler agrees on 1,042/1,042 programs in default, SPA, whole-program and editor modes,
326/326 in lowering and 416/416 in type projection. Rust tests, reference checks, installed package
tests and 69 verifier checks passed. The new stateful scenario passed the type, compiled, oracle and
SSR runners. The benchmark and deployment figures above are from the earlier run.

## Dependency retest on 2026-12-13

Kobalte 2.1.0 resolves B5. Select passes all seven runtime checks including the
console assertion. The obsolete expected failure was removed. The package now accepts
a shadow root as a portal mount, and the draft generator preserves that DOM type.
Start and Router work together on 2.0.0-rc.12.

The released Solid 2.0.5 packages and main at `2fc31b020` both failed S-effect-store-1,
S-region-7 and S-store-7 in the oracle. The runtime teardown test also rejected an
action called by a cleanup on 2.0.5. The initial retest pinned the reference build and Rust compiler to
`5420b4a7c`, the release commit for 2.0.4. Its oracle and both compilation paths
pass 222 scenarios each, with five recorded frame differences. The declaration
budgets remain unchanged. The updated benchmark passes 121/121 runtime checks and
catches 110/111 negative cases. The silent hydration mismatch remains.

### Solid 2.0.5 compatibility follow-up

The reference build and Rust compiler now use `c6b68980d`, the release commit
for Solid 2.0.5. The original three scenarios and the teardown test pass unchanged.
The runtime suite also passes against an isolated installation of 2.0.4.

- Store reads use Solid's public `snapshot` to recognize wrapped values. Reads through
  the proxy still track fields and see optimistic writes. Equality checks direct identity
  first because a modified row can produce a fresh snapshot on each call. An untouched
  row retains the identity of the record used to register it.
- Effect disposal uses the cleanup returned from `onSettled`, so teardown can invoke
  actions. The server reserves the same hydration ID. Omitting that registration broke
  element adoption in 19 scenarios.
- A development build checks for duplicate keys on the proposed rows. Reading the store
  immediately after a write can still show the previous frame.

All 33 verification records were regenerated with the new dependencies. Their rows
were identical to the previous records. The port audit passed.

## Correctness search on 2026-12-13

A search for incorrect Solid programs that RX still accepted, with fixes and an SSR integration app, is in
[CORRECTNESS-2026-12-13.md](CORRECTNESS-2026-12-13.md). New compile errors:

- `LOST_UPDATE` (AC-1h): a plain read-modify-write of a source an action holds;
- `AWAIT_IN_EFFECT` (EF-3a): an `await` that both emitters dropped;
- `PROMISE_CALLBACK` (AC-1i): `.then`/`.catch`/`.finally` on a promise.

Runtime fix: `refresh` and `affects` on a caught equation. Before the fix, the app crashed (`INVALID_REFRESH_TARGET`),
and `affects` never set `pending?`.

JS boundary: rx-verify now checks what a call writes into its arguments, and all 33 port records were re-recorded with
unchanged statuses.

## Safety review, second round (2026-12-13)

[SAFETY-2026-12-13.md](SAFETY-2026-12-13.md) closes the gaps that were left open:

- `LOST_UPDATE` now follows contexts provided in another module, through re-exports, printed signatures and installed
  packages (`awaits`, `forwards` and `nowait` on component signatures).
- Callbacks given to one JS host together are one change. A run-now call launches what it runs. rx-verify refutes a
  `handler` that is called synchronously.
- EF-1b reads a method's receiver when an equation replaces it.
- 68 of the 592 open JS declarations were closed by a new instantiation probe, new fixtures and sound static proofs.
  The remaining 524 are listed with their reasons.
- Development builds compare hydrated text with the server's (SV-7c), so B4 is caught.
- `query-mutation` is down to 27 words (baseline 26). `sequential-awaits` stays at 3 (baseline 0). The options are in
  the report.

## Remaining limitations and upstream blockers

- **Undeclared JS retention.** The compiler trusts a host's `keeps`/`relays`. `rx-verify` catches undeclared retention
  on the direct callback paths exercised by probes. Other paths, indirect callbacks and relay behavior remain unchecked.
- **LOST_UPDATE.** The gaps listed in [CORRECTNESS-2026-12-13.md](CORRECTNESS-2026-12-13.md) are closed
  ([SAFETY-2026-12-13.md](SAFETY-2026-12-13.md)). Host groups are conservative, and `.d.rx` words written by hand are
  trusted where no probe exercises them. `SNAPSHOT_IN_EFFECT` is an error since the 2026-12-13 ruling (EF-1b).
- **Word gate.** `query-mutation` 27/26 (`handler` on `mutationFn`) and `sequential-awaits` 3/0 (`pure` on three loads).
  Both need your decision on the baseline. See [SAFETY-2026-12-13.md](SAFETY-2026-12-13.md#5-the-strict-word-gate).
- **MO-10l** checks only what declarations say. An undeclared cache is not checked. A computed key is checked for its
  inputs, not for uniqueness.
- **Vite.** Watch and host resolution need the unreleased plugin branch. HMR of `.rx` modules and automatic rebuilds
  of linked dependencies are not validated.
- **B3** is development-only advice. Production does not scan.
- **B4** (Solid `@solidjs/web` adoption without comparison) and **B6**
  (five Solid rulings not built) are upstream, each with a reproduction and the proposed change.
- **Ports.** 625 declarations still lack evidence, and the work is per host (above).
- **Deployment.** Browser diversity (only Chromium is installed), real hosting and network, long uptime and large
  apps are unmeasured.
- Plain `mapArray` over a keyed store reconcile recreates row proxies on a reorder. RX's compiled `For` keeps the
  regions (S-store-keyed-reorder passes compiled), so this has no RX impact. It is noted in case a Solid upgrade
  changes the store.
