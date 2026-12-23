# 99 — Diagnostics, binned

**Status: DRAFT.** Solid 2.0's diagnostic table
(`documentation/solid-2.0/08-dev-diagnostics.md`, quick reference) with each
code assigned to one bin. The first bin is the grammar; the second is the
checker; the third stays runtime attribution. Codes keep Solid's names so a
compile-time error and the dev-mode runtime error mean the same thing.

Bins:

- **U — Unwritable.** The grammar has no position for the program. Parse or
  scope error. Cites the rule that removes the position.
- **S — Static.** A query over the static graph (inputs, regions, lanes).
  Compile error or warning.
- **R — Runtime.** Timing, data-dependent, or cross-module-dynamic. Stays in
  the runtime's attribution engine unchanged.
- **S/R** — static within a module, runtime across component boundaries where
  the edge is dynamic (a prop getter, `dynamic()`).

| Code                              | Bin | Rule / note                                                        |
| --------------------------------- | --- | ------------------------------------------------------------------ |
| `REACTIVE_WRITE_IN_OWNED_SCOPE`   | U   | W-2: reactive scope has no statement position                      |
| `ACTION_CALLED_IN_OWNED_SCOPE`    | S   | R-io-3: an action called in reactive scope (an io import: `IO_IN_REACTIVE`) |
| `IO_IN_FN` (new)                  | S   | R-io-2: io called by the setup of a `fn` that declares state (2026-12-21; any `fn` that calls io before) |
| `ASYNC_STORE_SETTER`              | U   | ST: a draft block is synchronous by grammar                        |
| `STRICT_READ_UNTRACKED`           | U   | E-4/E-5: the only snapshots are initializers and `peek`            |
| `UNTRACKED_READ_AFTER_AWAIT`      | U   | R-pending: inputs are static; no tracking window                   |
| `PENDING_ASYNC_UNTRACKED_READ`    | S   | 04 R-8: `UNGUARDED_SNAPSHOT` (new): a handler's snapshot of a value with no committed value or a failure row, neither handled (`-> v`, `try`/`catch`) nor covered (`disabled` reading it, or inside its `loading` and `errored` regions) |
| `PENDING_ASYNC_FORBIDDEN_SCOPE`   | S   | same                                                               |
| `OPTIMISTIC_WRITE_WHILE_LOADING`, `OPTIMISTIC_WRITE_BEFORE_LOAD` | S | 06 AC-3a: `GUESS_WHILE_LOADING` (new; `guess` for `optimistic`, as in 07 decision 18), a guess a click can make while its value loads a new question or its first one, from an element not covered |
| `PRIMITIVE_IN_FORBIDDEN_SCOPE`    | U   | SC-2: declarations do not occur in imperative scope                |
| `PRIMITIVE_IN_EFFECT_CALLBACK`    | U   | same                                                               |
| `CLEANUP_IN_FORBIDDEN_SCOPE`      | U   | EF-5: cleanup is the apply block's return                          |
| `MISSING_EFFECT_FN`               | U   | EF-1: an effect is two halves by grammar                           |
| `SYNC_NODE_RECEIVED_ASYNC`        | U   | R-pending: the row says                                            |
| `FLUSH_IN_EFFECT_CALLBACK`        | U   | W-3: no API to split an instant                                    |
| `NO_OWNER_EFFECT`                 | U   | O: every declaration has a region                                  |
| `NO_OWNER_CLEANUP`                | U   | same                                                               |
| `NO_OWNER_BOUNDARY`               | U   | same                                                               |
| `RUN_WITH_DISPOSED_OWNER`         | S   | O-3: its static form is `REGION_ESCAPE`; the runtime error stays the JS-boundary backstop (CN-3b) |
| `SETTLED_CLEANUP_UNOWNED`         | S   | EF-7: an `onSettled` callback that returns a cleanup (EF-5's shapes); `effect () { … }` is the owned form (EF-4) |
| `ON_FLUSH_IN_OWNED_SCOPE`         | S   | EF-8: `onFlush` in reactive scope is `IO_IN_REACTIVE`, an error (Solid: a dev warning) |
| `SNAPSHOT_ARGUMENT` (new)         | S   | E-10: reactive argument to a value parameter at an instantiation       |
| `SNAPSHOT_INITIALIZER` (new)      | S   | E-4 / DV-6: a source initializer reads a reactive value outside `peek(…)` |
| `SNAPSHOT_KEPT` (new)             | S   | E-5a: a `peek` kept where it is read (an equation, a provision, a view, an argument) of a value that changes |
| `INVALID_REFRESH_TARGET`          | S   | `refresh` requires a source with a question (V-9), or a function that answers later (AC-4a) |
| `INVALID_AFFECTS_TARGET`          | S   | same                                                               |
| `LOADING_ON_OUTSIDE_HOLD`         | S/R | H: a reader of the `on` data outside the boundary; S within a component (08 CN-3e), R through a prop |
| `ASYNC_OUTSIDE_LOADING_BOUNDARY`  | S/R | H: a pending reader with no armed boundary on its path; S only in a client-only build, for a first load (08 CN-3d) |
| `EFFECT_WRITES_OWN_SOURCE`        | S   | C-3: an error (ruled 2026-10-23); closures the apply creates are exempt |
| `EFFECT_RELAY_TEAR`               | S   | C-3a: an apply's own write of a source declared beside the effect, computed from reactive values — an error since 2026-11-22 (it was advisory) |
| `ASYNC_WATERFALL`                 | S   | R-pending: `await` whose inputs depend on another `await`          |
| `SILENT_HOLD` (structural form)   | S/R | H-9: a write whose cone contains no probe; timing form stays R     |
| `HUGE_FAN_IN`, `WIDE_SCOPE_DEPS`  | S   | counts on the static graph                                         |
| `HUGE_FAN_OUT`                    | S/R | static within module                                               |
| `DYNAMIC_ASYNC_COMPONENT`         | S   | R-pending on a component-typed value                               |
| `LONG_HOLD`                       | R   | timing                                                             |
| `FALLBACK_FLASH`                  | R   | timing                                                             |
| `STACKED_HOLDS`                   | R   | timing                                                             |
| `ABANDONED_FLIGHTS`               | R   | timing                                                             |
| `UNTRACKED_ASYNC_HANDLER`         | R   | timing; the structural half (no write before `await`, no `action`) is S |
| `HOT_SCOPE_*`                     | R   | profiling                                                          |
| `WASTED_RECOMPUTE`                | R   | data-dependent                                                     |
| `UNSTABLE_MEMO_OUTPUT`            | R   | data-dependent (partly S once ST decides structured equality)      |
| `UNSTABLE_LIST_IDENTITY`          | S   | ST-4b: unkeyed rows over rebuilt records |
| `IMMUTABLE_UPDATE_IN_STORE`       | U   | ST: a structured equation is a delta over `pre`, not a replaced container |
| `GUESS_REVERTED`                  | R   | data-dependent                                                     |
| `GRAPH_GROWTH`                    | R   | profiling                                                          |
| `REACTIVITY_HALTED`               | R   | an error escaping every boundary                                   |
| `REACTIVE_FEEDBACK`               | R   | 02 C-3: effect applies, `onFlush` and `onSettled` runs of the page, over 1,000 **and** over a second without the browser running a task, are throttled to a task each; runs that keep restarting themselves through those tasks for another second fail with it (2026-12-17, review fixes: a count, or a clock that a task queue hid, halted valid bursts) |
| `INVARIANT_VIOLATION`             | R   | runtime internal                                                   |
| `SETTLE_WALK_UNINITIALIZED_SOURCE`| U   | E-4: every source has an initializer                               |
| `SERVER_WRITE`                    | S   | 12 SF-4: a write in a server function's body (anywhere else a write is imperative scope, which the server never runs, SV-2) |
| `SSR_*`, `HEAD_*`, `LATE_HEADER_WRITE`, `FRAME_MARKER_CORRUPTED`, `LAZY_ASSET_UNMAPPED`, `PRELOAD_DESCRIPTOR_INVALID` | R | server/transport; out of scope for the language |
| `UNRECOGNIZED_INSERT_VALUE`       | R   | 13 TY-3b: Solid's `JSX.Element` takes any object, so a record shown by mistake is a run-time finding, as in Solid |
| `UNSCOPED_HOLE_ALLOCATED_IDS`     | R   | hydration                                                          |
| `HYDRATION_MISMATCH`              | R   | 10 SV-3c: a `pure` JS function computed differently on server and client; SV-7 narrows it to an assertion that lied. A text's: a development build's comparison as the page hydrates (SV-7c, 2026-12-13) |
| `LOWERCASE_EVENT_ATTRIBUTE`       | U   | X: handlers are a grammar form                                     |

## Codes the checker adds

`ref/src/check.ts` (08) reports these, each with the rule it enforces. Where
Solid has no code for the shape (its runtime cannot see it), the code is new.
Every row has a rejected variant in `scenarios/S-check-1.md` or the scenario
named.

| Code                              | Bin | Rule  | Scenario |
| --------------------------------- | --- | ----- | -------- |
| `DUPLICATE_DECLARATION`           | S   | E-7; MO-1f: a name an import binds, imported or declared again in its module | S-check-1, S-module-60 |
| `SHADOWED_IMPORT` (new)           | S   | MO-1d | S-module-1 |
| `CYCLE`                           | S   | C-1 (CN-3a: union of branches; only an equation's own `pre` breaks it) | S-check-1, S-core-1 |
| `PRE_OF_NON_REACTIVE`             | S   | C-2   | S-check-1 |
| `UNBOUND`                         | S   | lexical scope (a component sees its declaration site, RG-7a; `props` of a component that declares none, RG-4b) | S-check-1 |
| `INVALID_ARGUMENT_SPREAD` | S | E-9: a call spreads outside a named native function's rest positions | S-module-54 |
| `ARGUMENT_COUNT` (new)            | S   | AC-1f: a call of a declared action with another number of arguments than its parameters | S-check-1 |
| `COMPUTED_KEY_NOT_IMPORTED` | S | E-13: a record field keyed by a name the program binds (a computed key is an imported value, read once) | S-module-63 |
| `UNKNOWN_COMPONENT`, `COMPONENT_AS_VALUE` | S | RG-4a; RG-4e, component props; MO-11a, MO-11c, MO-11f for JS components and factories; MO-11s, a component given to JS that says nothing of where it renders it, is checked under a root of its own | S-check-1, S-region-5, S-region-20, S-region-21, S-module-5, S-module-6, S-module-27 |
| `VIEW_FN_EXPECTED`, `VIEW_FN_MISPLACED` | S | MO-11k (render props) | S-module-14 |
| `INSTANTIATION_NOT_BOUND`         | S   | E-9 / RG-6 | S-region-6 |
| `SNAPSHOT_ARGUMENT`               | S   | E-10  | S-region-6 |
| `SNAPSHOT_INITIALIZER`            | S   | E-4 / DV-6 | S-surface-1 |
| `SNAPSHOT_KEPT`                   | S   | E-5a  | S-surface-6, S-surface-8 |
| `IO_IN_REACTIVE`                  | S   | IO-2 / R-io-3 | S-surface-1 |
| `ACTION_CALLED_IN_OWNED_SCOPE`    | S   | IO-2 / R-io-3, R-io-3a | S-check-1, S-module-29, S-module-30, S-module-31 |
| `IO_IN_FN`                        | S   | R-io-2 | S-module-41, compiler/test/simplicity.mjs |
| `ASYNC_CALLBACK`                  | S   | 04 R-io-5: a closure answering a promise where its caller consumes a synchronous result (a collection method's callback, a JS row's callback whose declared result has no promise member) | S-callback-2, S-callback-6, S-module-41 |
| `FUNCTION_ADAPTER` (new)          | S   | 04 R-io-5a (2026-12-16): `.call`, `.apply` or `.bind` of a function a rule asks about | guide/diagnostics.md, S-module-57, S-module-75, S-check-3, S-action-7 |
| `REACTIVE_WRITE_IN_OWNED_SCOPE`   | U/S | W-2 (a statement position) / SC-3 (a statement-bodied closure in reactive scope) | S-core-1, S-check-1 |
| `WRITE_TO_NON_SOURCE`             | S   | W-1, RG-6d | S-core-1, S-check-1, S-factory-1 |
| `DRAFT_WRITE_OUTSIDE_DRAFT`       | S   | ST-3a | S-store-2 |
| `DRAFT_ESCAPES` (new)             | S   | 09 MO-10i: a library's draft is a place — named only in its own callback (not in a closure made there, nor after an `await`), handed only to a closure written at its setter's call, by a setter that is called by its own name | S-module-25 |
| `RESULT_AS_VALUE` (new)           | S   | 09 MO-10f, RG-6d: a result whose fields hold or fail is read a field at a time | S-module-11, S-factory-4 |
| `RENDERS_ESCAPES` (new)           | S   | 09 MO-11l: a value `renders` checked where it is bound, or anything that may hold a part of it, leaving its region; MO-11o: a `renders` prop given a value whose components the checker cannot name | S-module-16, S-module-22, S-module-33 |
| `ASYNC_STORE_SETTER`              | S   | ST-3b | S-check-1 |
| `GUESS_OUTSIDE_HOLD`         | S   | AC-3 (an `effect`'s apply block: never an action, AC-1b) | S-check-1, S-infer-1 |
| `HELD_WRITE`                      | S   | AC-1c | S-infer-2 |
| `HELD_TRANSIENT_READ` (new)       | S   | AC-1p (2026-12-22): a view plainly reads a value an action sets and puts back before it ends | S-held-transient |
| `STALE_OWN_READ`                  | S   | AC-1d; at an application, a component that writes one prop and then reads another (2026-12-23) | S-infer-5, S-infer-16, S-infer-called-action, S-module-79 |
| `WRITE_IN_SETTER`                 | S   | W-6 | S-infer-called-action |
| `COUPLED_WRITES`                  | advice | E-3 | S-core-eager |
| `ACTION_IN_SETTER`                | S   | W-6 | S-infer-called-action |
| `WRITE_BEFORE_AWAIT` (new)        | advice | AC-1c (2026-12-16): a plain write a declared action, or an action started beside it, holds while its work runs | S-action-8, S-action-9 |
| `STARTED_TOGETHER` (new)          | advice | AC-1n (2026-12-21): two actions that await, or one on each turn of a loop, started by one run | S-action-13, S-action-18 to S-action-24 |
| `CATCH_WITHOUT_AWAIT` (new)       | advice | AC-7 (2026-12-22): a `try` that waits for nothing and drops the promise of a JS call | compiler/test/unasked.mjs |
| `GUESS_WITHOUT_REFRESH` (new)     | advice | AC-3, AC-4 (2026-12-22): a guess of a server's answer that nothing asks for again | compiler/test/unasked.mjs |
| `REFRESH_TOO_EARLY` (new)         | advice | AC-4 (2026-12-23): a `refresh` before the work it follows is done, or before it starts | compiler/test/unasked.mjs |
| `PENDING_ACTION`                 | advice | 04 R-9, probing a declared action instead of a source it affects | S-infer-8 |
| `KEPT_IDENTITY` (new)             | advice | 02 SC-2d (2026-12-16): a record a run keeps, compared with `==`, `!=`, `includes`, `indexOf` or `lastIndexOf` | S-snapshot-3 |
| `DRAFT_IDENTITY` (new)            | advice | 03 RG-2e (2026-12-17): a draft seeded once from props, sent beside another field of props that an unkeyed application can replace; a one-item row of an id (`for id in [cur.id]`) is a key; also a draft that starts empty, a form made from a prop, and an editor of another module or inside the component applied (2026-12-23) | compiler/test/safety.mjs, S-module-82 |
| `KEY_NOT_SCALAR` (new)            | S, or when the key is read | 03 RG-2e (2026-12-16): a component's `key` that is a record or a list | S-region-19 |
| `KEY_IS_IDENTITY` (new)           | S   | 03 RG-2e (2026-12-16): `key={…}` on a component that has a prop of that name | S-region-18 |
| `STALE_WRITE_BACK`                | S   | AC-1e | S-infer-6, compiler/test/stale-values.mjs |
| `STALE_CAPTURE`                   | S   | AC-1g | S-infer-7 |
| `LATER_NOT_LIFTED` (new)          | S   | 07 §3 (2026-12-13): a callback with a pending result supplied to a `syncResult` prop, or a call that answers later where no lowering can lift it — inside a closure of an equation, a view read, an effect's input, a provision or a `fn` body, or a function that answers later handed as a value (`xs.map(cb)`, an alias, an import) — not a callback in a record or array argument of a call that is not an RX `fn`, or one handed to a JS function called by name or to a method that answers later itself (an RX `fn`, local, aliased or imported, declares nothing); or used inside a `fn` body rather than passed on as its answer, including an `await` of the body's own that is not its last step; or an `await` written inside an expression closure of reactive scope (a non-handler prop of an RX component included), however the closure is handed | S-infer-13, S-infer-14 |
| `LOST_UPDATE` (new)               | S   | AC-1h (2026-12-13): a write computed from its own source (directly, or through an action's parameter) while an action may hold a write to it; a plain read of the source beside its functional write, whose value is given to an action that awaits (2026-12-16); an action that awaits given where a `nowait` input is called | S-infer-8, S-infer-9, S-infer-13, S-infer-14, S-infer-15, S-module-79, S-module-81 |
| `PROMISE_CALLBACK` (new)          | S   | AC-1i (2026-12-13): a callback given to a known promise | S-infer-8 |
| `AWAIT_IN_EFFECT` (new)           | S   | 02 EF-3a (2026-12-13): an apply block suspends or returns a known promise | S-infer-8 |
| `SNAPSHOT_IN_EFFECT` (new)        | S   | 02 EF-1b (2026-12-13; advice before): an apply block reads a changing value it does not take as an input, outside `peek` (a function called or handed on is not a read) | S-check-2 |
| `GUESS_NO_QUESTION`          | —   | retired 2026-11-20: any source takes a guess (AC-3, ST-5c; 07 decision 21) | S-guess-writable-1, -2 |
| `GUESS_ON_DEFERRED`          | S   | AC-3 / ST-5c (a deferred equation lags its truth, V-16) | S-guess-equation |
| `GUESS_WHILE_LOADING`        | S   | AC-3a (Solid's `OPTIMISTIC_WRITE_WHILE_LOADING`, at compile time); also a guess built from a value that has no first answer yet (2026-12-22) | S-guess-equation, S-guess-overlap, check.rs unit tests |
| `SERVER_IMPORT` (new)             | advice | SF-5e (2026-12-23): a JS import only server functions use, not marked `server`, so its module is in the page's files | compiler/test/unasked.mjs |
| `STALE_AFTER_UPDATE` (new)        | advice | AC-4b (2026-12-23): a command whose declaration says `updates(f)`, and nothing in the run asks `f` again | compiler/test/unasked.mjs |
| `INVALID_REFRESH_TARGET`, `INVALID_AFFECTS_TARGET` | S | AC-4, AC-4a, AC-5 | S-check-1, S-action-29 |
| `REGION_ESCAPE`                   | S   | O-3, O-3a, O-3b, O-4a (a closure given to what keeps its argument, 2026-12-12), O-4b (through a relay, 2026-12-13) | S-check-1 (seven shapes), S-module-1, S-region-10, S-region-11, S-region-12, S-region-13 |
| `UNSTABLE_LIST_IDENTITY`          | S   | ST-4b (freshly mapped records or stateful rows over replaceable records) | S-store-3, S-store-keyed-reorder |
| `CONTEXT_NOT_FOUND`               | S   | RG-7b (over the static application tree; a context with a default is always found); MO-12b for a JS hook; MO-12e for one that reads it only without a given argument or options field | S-check-1, S-region-7, S-ai-feed, S-context-1, S-module-7, S-module-67 |
| `ROW_NARROWER_THAN_INFERRED`      | S   | CN-4a (checked only where a row is written); R-f-9 for `fails(…)` | S-check-1, S-fail-1 |
| `EFFECT_WRITES_OWN_SOURCE`        | S   | C-3 (directly or through equations; not closures the apply creates; since 2026-12-17 also a returned cleanup, and an `onSettled`/`onFlush` callback registered in the apply, that writes one) | S-check-2, compiler/test/safety.mjs |
| `UNHANDLED_FAILURE`               | S   | R-f-5 / CN-6a (over the static application tree; props where read, children where rendered) | S-fail-1, S-fail-2 |
| `CATCH_NOT_ON_AWAIT` (new)        | S   | R-f-4: a `catch` after anything but an `await` (a failed value is shown by an `errored` region where it is read; 2026-11-19) | S-fail-1, S-catch-snapshot |
| `UNCAUGHT_ACTION_FAILURE`         | S   | R-f-6 / CN-6a (incl. a prop the action reads, checked at each application); a function that can reject, given to a prop or a context whose readers await it outside a `try` (2026-12-23) | S-action-1, S-fail-2, S-module-80 |
| `REJECTION_DROPPED`               | S   | R-f-6 (a `rejects(…)` action's promise that no caller awaits; since 2026-12-14 also a JS fn's whose declaration says `rejects(…)`, called as a statement, kept in a local never used, or handed on through an alias or a callback); R-f-6a (2026-12-16): a function that can reject given to a call that is not known to handle what it answers | S-action-5, S-action-6, S-module-73 |
| `REJECTING_FUNCTION_VALUE` (new)  | S   | R-f-6a (2026-12-16): a function that can reject kept as a value where its calls cannot be seen: an item of a list, another name for it, a source, a field JavaScript calls by itself | guide/diagnostics.md, S-action-5, S-action-6 |
| `CONTROLLED_WITHOUT_CHANGE`, `DEFAULT_PROP_CHANGES` (new) | S | 09 MO-11t (2026-12-14): a declared controlled prop given a changing value without its change callback; its `default…` prop given a value that changes | S-module-74 |
| `NAMED_NOT_CALLED` (new)          | S   | 02 EF-5b (2026-12-14): a statement that only names a function — `props.onCycle` in a handler, `() => { stop }` as an effect's cleanup (a record `{ stop }`) — does nothing; call it | S-module-73 |
| `NOT_AN_ERROR_CLASS`              | S   | R-f-1 | S-fail-1 |
| `WRITE_TO_NON_SOURCE` (MO-2)      | S   | MO-2a: an imported source is read-only | S-module-1 |
| `IMPORT_ROW_MISMATCH`             | S   | MO-4a: `pure` / `fails` on an `.rx` import | S-module-1 |
| `MODULE_CYCLE`                    | S   | MO-5  | S-module-1 |
| `MUTATION_IN_PLACE` (new)         | S   | 02 W-1a: an Array's mutating method on the value of a source, an equation, a prop, a provision or a row (Solid: a signal's array pushed to, a store written outside its setter — silent, or a dev warning); since 2026-12-14 also on a JS module's constant, typed or not, which every reader of the module shares | guide/diagnostics.md, `bench/tasks/source-mutation`, S-module-73 |
| `LIST_NOT_OWN` (new)              | S   | 02 W-1b (2026-12-16): a list changed in place that the function did not make, or no longer holds alone | guide/diagnostics.md, S-action-7 |
| `EXPIRED_EVENT_FIELD`             | S   | 02 SC-4a, a deferred read of a field borrowed during event dispatch; since 2026-12-17 also `preventDefault`, `stopPropagation`, `stopImmediatePropagation` after an `await` (or in an action called after one) | compiler/test/safety.mjs |
| `PROP_AFTER_AWAIT` (new)          | S   | 02 SC-2e (2026-12-17): a component's run reads data of its props after an `await` of its own (or in an action called after one), also through a `let` of the props or a name an `{if}` narrows; a closure handed on to run later that reads them beside a value the run took; a callback prop is exempt | compiler/test/safety.mjs, guide/diagnostics.md |
| `STALE_PACKAGE`                   | S   | 09 MO-9, incompatible installed package or dependency contract; since 2026-12-17 per used export: a dependency's unrelated change passes; contract rows 2 (2026-12-17, review fixes): a used export's row holds its `.d.ts` declarations too (a type's body, a component's props), and a contract without `rows: 2` is stale; contract rows 3 (2026-12-17, remaining fixes): a target lists the rows of each installed JS declaration it was checked against, compared as installed ("the declaration of `x` changed for `name`"), and a contract without `rows: 3` is stale | compiler/test/contracts.mjs, `packages::tests` |
| `DISPOSER_DROPPED` (new)          | S   | 02 EF-5a, dropped disposer or missing mandatory release; a release deferred from an apply to where nothing collects it, or dropped in an action, handler, `onFlush` or `onSettled` (2026-12-17) | guide/diagnostics.md, `bench/tasks/listener-cleanup` |
| `RELEASE_AS_UPDATER` (new)        | S   | 02 EF-5a, W-6 (2026-12-17): `x := start()` where `start` answers a release — the write would run it as an updater | compiler/test/safety.mjs, guide/diagnostics.md |
| `DUPLICATE_KEY` (new)             | S/R | 06 ST-4d: two rows of a keyed list written with one key (S); keys computed at run time are the data's (R: a development build's console warning, 2026-12-12) | guide/diagnostics.md, `bench/tasks/duplicate-keys` |
| `KEY_MISSES_INPUT` (new)          | S   | 09 MO-10l: work a declaration caches under a key (`keyed`) reads an input no `key` argument reads (2026-12-12) | S-module-59, `bench/tasks/query-mutation` |
| `KEYED_WITHOUT_KEY` (new)         | S   | 09 MO-10l/MO-10m: `keyed` on a native `fn`'s parameter or field with no `key` beside it (a `.d.rx` row saying so is refused when it is read; 2026-12-13) | S-module-61 |
| `CONTRACT_WORD_UNREAD` (new)      | S   | 09 MO-10m: `key`, `keyed`, `tracked` or `handler` on a native `fn`'s parameter where no contract is read (a nested record's field, a function type's parameter, a type argument, a union member; 2026-12-13); `cleanup` anywhere but a result (in a `Promise`, a record, a tuple, a parameter; 2026-12-17) | S-module-61, `ports/tanstack-solid-query/test/gaps` |
| `HANDLER_NOT_PROVEN` (new)        | S   | 09 MO-10m: a native `fn` marks a callback `handler` that its own summary calls in a computation (2026-12-13) | S-module-61, `ports/tanstack-solid-query/test/gaps` |
| `DUPLICATE_WIRE_ID` (new)         | S   | 10 SV-5a: two declared error classes, in packages with no name, that would cross to the client under one identity (refused where the declarations are loaded) | `a_wire_id_does_not_depend_on_the_entry_and_two_classes_never_share_one` (crate, `ref/units.ts`) |
| `NOT_EXPORTED`, `MODULE_NOT_FOUND` | S  | MO-6a; MO-12a for an undeclared JS context | S-module-1, S-module-7 |
| `NOT_A_CONTEXT`, `CONTEXT_AS_VALUE` | S | RG-7a | S-context-1 |
| `SOURCE_CONTEXT`, `WRITE_TO_NON_SOURCE` (O-4) | S | O-4: a context is read beneath its provision; `context x: source T` withdrawn (RG-7c, 2026-10-31) | S-context-1 |
| `ROW_NARROWER_THAN_INFERRED` (RG-7e) | S | a provision wider than its context's declared rows | S-context-1 |
| `SERVER_CAPTURE`                  | S   | 12 SF-3: a server function names reactive state (by kind; through the fns it calls, in other modules too) | S-sf-1, S-sf-3 |
| `SERVER_WRITE`                    | S   | 12 SF-4 | S-sf-1 |
| `SERVER_ONLY`, `CLIENT_IN_SERVER` | S   | 12 SF-5a, SF-5c | S-sf-1 |
| `CLIENT_QUESTION_UNHELD`          | S   | 10 SV-7b: a client question's reader with no `loading` above it on some path (Solid: `ASYNC_OUTSIDE_LOADING_BOUNDARY`, at run time) | S-server-3 |
| `CLIENT_NOT_AWAITED`              | S   | 12 SF-5b | S-server-3 |
| `STYLE_PLACEMENT`                 | S   | 07 CSS-1: a `<style>` off its view's top level, or a second one | S-surface-2 |
| `STYLE_EXPRESSION` (new)          | U   | 07 CSS-1: a `<style>` whose braces hold anything but one template literal with no `${…}` (2026-12-21) | compiler/test/safety.mjs |
| `UNTIL_PREDICATE`                 | S   | 06 AC-6: `until`'s argument is not a predicate `() => e` | S-action-2 |
| `HOOK_CALLBACK` (new)             | S   | 02 EF-7, EF-8: `onSettled`'s or `onFlush`'s argument is not a closure `() => { … }` | S-flush-1 |
| `SETTLED_CLEANUP_UNOWNED`, `IO_IN_REACTIVE` (EF-7, EF-8) | S | an `onSettled` callback returning a cleanup; either hook called in reactive scope | S-settled-1, S-flush-1 |
| `AWAIT_IN_EXPRESSION` (new)       | S   | 06 AC-1: an `await` inside an expression of imperative scope — a run suspends only at a statement (`await e`, `let v = await e`, `x := await e`, each with a `catch` if wanted) | S-await-1 |
| `TOP_LEVEL_MARKUP`                | S   | 09 MO-1c: markup at a module's top level — the view is `export default component App` | every scenario |
| `CONTENT_MODEL`                   | S   | 10 SV-7d: nesting the HTML parser restructures, across templates (component roots, branches, placed children) | S-server-4 |
| `IMPORT_ROW_MISMATCH` (SF-5)      | S   | `server`/`client` on an import that a `.d.rx` declares otherwise, or of an `.rx` module | S-sf-1, S-sf-3 |
| `WIRE_VALUE`                      | S/R | 12 SF-6a: at compile time where the types are known (13 TY-5a), else at run time | S-sf-1, S-types-1 |
| `MISSING_AWAIT` (new)             | S   | 04 R-1a: an equation whose value may be a promise or a stream, which Solid's memo would consume; write `await e` (13 TY-5b) | S-types-1 |
| `NESTING_TOO_DEEP` (new)          | S   | 11 CP-9a (2026-12-18): text nested past 256 levels (brackets, operators, closures, blocks and markup together), refused by both parsers before anything walks it; before, a stack overflow | compiler/test/safety.mjs (CP-9a boundary pairs) |
| `ANALYSIS_TOO_DEEP` (new)         | S   | 11 CP-9b (2026-12-18): an inference opened past 256 others (a long chain of names or fns, each reading the next), or (2026-12-21) one run's loops, one inside another, were read as 20,000 blocks, or recorded 50,000 calls and writes again, or one loop still held something new after 64 turns; the module is refused, never passed, and so is each module that imports it, at the import | compiler/test/safety.mjs (CP-9b), eval/results/callback-followups-2026-12-18/stress.mjs |
| `TSnnnn`                          | S   | 13 TY-1: TypeScript's errors over the projection, on `.rx` lines | S-types-1 |

## The advisory rows (ruled 2026-10-23, in part)

(2026-11-22: the advisory tool's first row exists. The checker returns
`advice` beside its diagnostics — `rxc check` prints `advice CODE …`
lines and `--json` an `advice` list, `ref/check.ts` the same, and the
two are compared as the diagnostics are. `ASYNC_WATERFALL`: in one
imperative run, an `await` of a pure question written after another's,
reading nothing bound since the first — the second waits for the first
for nothing; ask both and await them together, or make each an equation,
which Solid asks side by side. Two awaited io calls are not advised:
their order may be the point. S-await-1, `bench/tasks/sequential-awaits`.
The second row, `SNAPSHOT_IN_EFFECT` (02 EF-1), was advice until
2026-12-13 and is now an error (02 EF-1b, bin S): an apply block's own
statement reads a changing value its effect does not take as an input,
outside `peek` — once per value and effect, at its first site. The check
includes local initializers and the expression that supplies a loop. It
distinguishes known sibling paths, so `props.user.id` does not cover
`props.user.name`. It treats a whole object input as covering its
children and avoids guessing the field selected by a dynamic key. A
function called or handed on is not a read (EF-1b (b)). S-check-2,
`bench/tasks/effect-derived`.

`WRITE_BEFORE_AWAIT` (06 AC-1c, 2026-12-16): a plain write in a declared
action, or beside work a run starts, that waits for that work, once per
source and run. S-action-8, S-action-9.

`STARTED_TOGETHER` (06 AC-1n, 2026-12-21): calls of actions that await,
started by one run and not waited for, where one of them at least then
shows something, once per run. S-action-13 to S-action-24.

`KEPT_IDENTITY` (02 SC-2d, 2026-12-16): a record a run keeps, compared by
identity with one it did not take from the same place. S-snapshot-3.)

The editor exposes advice as LSP Information. The compiler keeps it
in a separate `advice` list for both fresh and incremental analyses.
The following cases have regression tests in S-await-1 and S-infer-3.

- `PENDING_ACTION` (R-9) points to a direct probe of a declared action.
  An `affects` declaration and a probe of that source report progress.
- `ASYNC_WATERFALL` follows simple aliases of explicitly pure imports.
  An intervening command, control-flow boundary or nested call in the
  arguments prevents the suggestion. A later question using the first
  answer stays sequential.
- `GUESS_AFTER_AWAIT` (AC-3) points to a first guess on a target in a
  block immediately after an awaited call with a discarded answer. A
  computed guess with a call, one using a bound reply, or a second guess
  on the same target in that block may intentionally need the delay.
- `GUESS_WITHOUT_WORK` (AC-1b) covers an inferred action containing
  guesses, simple local bindings and optional scheduled callbacks, with
  no separate work in the body. Calling another action can supply a
  hold. Named actions can share a caller's hold and stay quiet.
- `CATCH_WITHOUT_AWAIT` (AC-7, 2026-12-22): a `try` with a `catch`, no
  `await` in it, whose statements call only imported JS functions that
  answer a promise and are not declared `rejects(…)`. Another call in the
  `try` prevents it: the `catch` may be for that. A bare call outside a
  `try` is left alone: work nobody waits for is often meant.
- `GUESS_WITHOUT_REFRESH` (AC-3, AC-4, 2026-12-22): an action guesses `x`,
  whose value is `await f(…)` of a pure import (not `await*`: a stream
  answers again by itself), and awaits. Exact in what
  it needs: only clicks and the like start the action (R-f-6), and nothing
  that could ask again is in reach. A `refresh`, a call of an action, a
  prop, a context or a parameter in the body, a write to `x` or to what its
  question reads, a handler that does more than start the action, and,
  where the action writes at all, a `refresh x` anywhere in the module
  (an effect may run it) each prevent it.
- `REFRESH_TOO_EARLY` (AC-4, 2026-12-23): in one run, `refresh x` with no
  later `refresh x`, and either a call before it that nobody waits for,
  with no `await` in between, in the same block or one around it; or
  nothing before it and, in the same block or one inside it, an `await` of
  such a call first after it. A call counts where it takes time and may
  change something: an io import declared to answer a promise, a server fn
  that is not `pure`, a value the summaries say awaits (`awaits`: an action
  here, imported, of a hook or a record). A prop is not known to. The first
  form leaves a call declared `rejects(…)` to `REJECTION_DROPPED`.
- `STALE_AFTER_UPDATE` (AC-4b, 2026-12-23): only where a declaration says
  `updates(…)`; one advice for each command of a run. It is per run: an
  action that leaves the `refresh` to its caller is told too, since another
  caller would miss it. A run that calls a prop is told at each application
  that leaves the answer old, with the application's line and tag. A call of
  another module's action is read by its signature; one that says nothing of
  what it asks, and every action of a context, is taken to ask.
- `rx-tsc` prints every advice as a warning (2026-12-23; it printed two
  codes). None fails the check.
- `DRAFT_UNDECIDED` (09 MO-8l, 2026-12-14, revised after review) stands
  for a refusal that rests only on a generated draft's undecided default
  (an io fn, a callback not `handler`, a value parameter, a component it is
  given rendered under a root of its own), in a project that chose
  `"reactivescript": { "drafts": "advice" }` (or `rxc check
  --drafts=advice`). Its text is the refusal's own (`IO_IN_REACTIVE [IO-2]
  …`) followed by the question to decide, where, and the file that chose
  the policy. Without that choice the refusal is the error itself, with
  the same question added. A refusal with any proven ground is never
  advice. S-module-26, S-module-73, S-module-74.
- `UNDECIDED_ROW` (rx-tsc, 09 MO-8j/MO-8l, 2026-12-14): under strict
  declarations, a row of a generated draft or one an open `// TODO` names;
  no record, static proof or `trusted` answers it.

Under CN-1a there is no warning tier, so an S row is a compile error or it
is not a diagnostic. `ASYNC_WATERFALL`, `HUGE_FAN_IN`, `HUGE_FAN_OUT`,
`WIDE_SCOPE_DEPS`, `SILENT_HOLD` (structural) and `UNTRACKED_ASYNC_HANDLER` (structural half) are **not errors** — they
are performance and shape advice about correct programs — and move to a
separate advisory tool that reads the same static graph and never fails a
build (the rustc/clippy split). `EFFECT_WRITES_OWN_SOURCE` is an error
(C-3); `EFFECT_RELAY_TEAR` (an effect copying one source into another — an
equation written the long way, with a one-instant tear, but also how a
source is synced into a JS-owned one) was advisory, and is an error since
2026-11-22 for the half that is in the program's text (02 C-3a): an apply
that writes a source declared beside it from reactive values. A frame
that shows one value beside another computed from its old self is not
"advice about a correct program" — it is the defect H-1 names, and the
server never computes such a source at all. What is synced into a
JS-owned value is a call, not a write, and stays the apply's. `DYNAMIC_ASYNC_COMPONENT` is a type question for the type layer (13);
`UNRECOGNIZED_INSERT_VALUE` stays Solid's, at run time (13 TY-3b). `LOADING_ON_OUTSIDE_HOLD` was one; since 2026-10-30 (Ryan) it is an error, 08 CN-3e: the old content stays up with no sign of the wait, a silent hold, which is a defect, not advice. (`SERVER_WRITE` was one; 12 SF-4 makes it a row rule.)

## Parse errors that name a habit

Not Solid codes: a parse error (U by construction) whose line reads like JavaScript, React or Solid carries the code of
the habit and the `.rx` it most likely meant, appended to the parser's own message (`hint` in `ref/src/parse.ts` and
`compiler/src/scan.rs`; scenario S-parse-hints). Any other parse error is `PARSE`. Every code, here and above, has a
section with a fix in `guide/diagnostics.md`, and the compiler's tests check its examples.

| Code         | What it looks like                                       |
| ------------ | -------------------------------------------------------- |
| `JS_LOCAL`   | `let` / `var` in a component or at top level (`const x = e` there is the equation `x = e`, 07 §2) |
| `JS_FUNCTION`| `function f() { … }`                                     |
| `JS_RETURN`  | `return <div>…</div>` in a component                     |
| `JS_API`     | `createSignal(…)`, `useState(…)`, … on a failing line, or `[a, b] = createStore(…)` when the module does not import that name (an imported one is its declared JS fn, 09 MO-10i) |
| `JS_MARKUP`  | markup inside an expression: `xs.map(x => <li>…</li>)`, `c && <p>…</p>`, `c ? <a/> : <b/>`; the text gives the view's form, `{for x in xs { … }}` or `{if c { … }}` |
| `JS_NEW`     | `new Set(xs)`, `new Map()`, `new C(…)`: an object is made in JavaScript, in an imported function |
| `ASSIGNMENT` | `x = …`, `x += …`, `x++` where a write `x := …` was meant (W-1), or on something that is not a `let` of the same body (07 §5a) |
| `REGEX_STATE` | `/…/g` or `/…/y` kept or tested: it remembers where it stopped (07 §3) |
| `REACTIVE_WRITE_IN_OWNED_SCOPE` | `() => x := …`: the arrow needs a braced body (W-2, SC-3) |

## Counting

| bin | codes |
| --- | ----- |
| U   | 21    |
| S   | 13    |
| S/R | 5     |
| R   | 17 (+ the SSR family) |

The U and S rows are the language's claim. Every one needs a scenario in
`scenarios/` whose verdict is "rejected", and an error message written for a
reader who will fix the program without running it.
