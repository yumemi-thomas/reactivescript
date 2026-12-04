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
| `IO_IN_FN` (new)                  | S   | R-io-2: a `fn` body that is `io`                                   |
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
| `INVALID_REFRESH_TARGET`          | S   | `refresh` requires a source with a question or an equation that asks itself (V-9, AC-4) |
| `INVALID_AFFECTS_TARGET`          | S   | same                                                               |
| `LOADING_ON_OUTSIDE_HOLD`         | S/R | H: a reader of the `on` data outside the boundary; S within a component (08 CN-3e), R through a prop |
| `ASYNC_OUTSIDE_LOADING_BOUNDARY`  | S/R | H: a pending reader with no armed boundary on its path; S only in a client-only build, for a first load (08 CN-3d) |
| `EFFECT_WRITES_OWN_SOURCE`        | S   | C-3: an error (ruled 2026-10-23), over the apply's run — its statements, an action of the module, a closure it calls, a store's setter (2026-11-29); closures the apply creates and does not call are exempt. A place is a path, a closure is followed under any name and through an Array's calling methods, and `refresh` of an input is the same loop (2026-11-29, the second review). C-3b (2026-11-29): effects that feed each other, the cycle named; a write that settles (one primitive constant, the only thing effects write there) is no step |
| `EFFECT_RELAY_TEAR`               | –   | advisory (below): C-3a, an apply's own write of a source declared beside the effect, computed from reactive values |
| `ASYNC_WATERFALL`                 | –   | advisory (below): an `await` of a question that reads nothing another `await` answered |
| `SILENT_HOLD` (structural form)   | S/R | H-9: a write whose cone contains no probe; timing form stays R     |
| `HUGE_FAN_IN`, `WIDE_SCOPE_DEPS`  | –   | advisory (below), not built: counts on the static graph           |
| `HUGE_FAN_OUT`                    | –   | advisory (below), not built                                        |
| `DYNAMIC_ASYNC_COMPONENT`         | S   | R-pending on a component-typed value                               |
| `LONG_HOLD`                       | R   | timing                                                             |
| `FALLBACK_FLASH`                  | R   | timing                                                             |
| `STACKED_HOLDS`                   | R   | timing                                                             |
| `ABANDONED_FLIGHTS`               | R   | timing                                                             |
| `UNTRACKED_ASYNC_HANDLER`         | R   | timing; the structural half (no write before `await`, no `action`) is S |
| `HOT_SCOPE_*`                     | R   | profiling                                                          |
| `WASTED_RECOMPUTE`                | R   | data-dependent                                                     |
| `UNSTABLE_MEMO_OUTPUT`            | R   | data-dependent (partly S once ST decides structured equality)      |
| `UNSTABLE_LIST_IDENTITY`          | S   | ST: key is on the type; unkeyed `for` over records is a diagnostic |
| `IMMUTABLE_UPDATE_IN_STORE`       | U   | ST: a structured equation is a delta over `pre`, not a replaced container |
| `GUESS_REVERTED`                  | R   | data-dependent                                                     |
| `GRAPH_GROWTH`                    | R   | profiling                                                          |
| `REACTIVITY_HALTED`               | R   | an error escaping every boundary                                   |
| `INVARIANT_VIOLATION`             | R   | runtime internal                                                   |
| `SETTLE_WALK_UNINITIALIZED_SOURCE`| U   | E-4: every source has an initializer                               |
| `SERVER_WRITE`                    | S   | 12 SF-4: a write in a server function's body (anywhere else a write is imperative scope, which the server never runs, SV-2) |
| `SSR_*`, `HEAD_*`, `LATE_HEADER_WRITE`, `FRAME_MARKER_CORRUPTED`, `LAZY_ASSET_UNMAPPED`, `PRELOAD_DESCRIPTOR_INVALID` | R | server/transport; out of scope for the language |
| `UNRECOGNIZED_INSERT_VALUE`       | R   | 13 TY-3b: Solid's `JSX.Element` takes any object, so a record shown by mistake is a run-time finding, as in Solid |
| `UNSCOPED_HOLE_ALLOCATED_IDS`     | R   | hydration                                                          |
| `HYDRATION_MISMATCH`              | R   | 10 SV-3c: a `pure` JS function computed differently on server and client; SV-7 narrows it to an assertion that lied |
| `LOWERCASE_EVENT_ATTRIBUTE`       | U   | X: handlers are a grammar form                                     |

## Codes the checker adds

`ref/src/check.ts` (08) reports these, each with the rule it enforces. Where
Solid has no code for the shape (its runtime cannot see it), the code is new.
Every row has a rejected variant in `scenarios/S-check-1.md` or the scenario
named.

| Code                              | Bin | Rule  | Scenario |
| --------------------------------- | --- | ----- | -------- |
| `DUPLICATE_DECLARATION`           | S   | E-7   | S-check-1 |
| `SHADOWED_IMPORT` (new)           | S   | MO-1d; 09 MO-8t (2026-11-25): any second binding — a parameter, a local, a loop's variable — of an import whose methods have rows of their own, reported on the import's line | S-module-1, S-module-42 |
| `CYCLE`                           | S   | C-1 (CN-3a: union of branches; only an equation's own `pre` breaks it; a provision of itself, RG-7b) | S-check-1, S-core-1, S-context-9, S-context-11 |
| `PRE_OF_NON_REACTIVE`             | S   | C-2   | S-check-1 |
| `UNBOUND`                         | S   | lexical scope (a component sees its declaration site, RG-7a; `props` of a component that declares none, RG-4b) | S-check-1 |
| `ARGUMENT_COUNT` (new)            | S   | AC-1f: a call of a declared action with another number of arguments than its parameters; a spread argument where a place has a rule of its own (2026-12-05) | S-check-1, `ref/syntax` |
| `UNKNOWN_COMPONENT`, `COMPONENT_AS_VALUE` | S | RG-4a; MO-11a, MO-11c, MO-11f for JS components and factories; MO-11q, `<wardic.div>` where wardic is a name of the module (a member component is applied through a name with a capital) is `UNKNOWN_COMPONENT`; MO-11s, a component given to JS that says nothing of where it renders it, is checked under a root of its own; MO-11c (2026-11-24), a component in a record or an array given to a JS component's prop whose type holds one is a value there, and so is one in a record or an array bound to a name where every mention of the name is such a prop (2026-11-25: read elsewhere, exported or given to none, the binding is `COMPONENT_AS_VALUE`) | S-check-1, S-region-5, S-module-5, S-module-6, S-module-24, S-module-27, S-module-39 |
| `VIEW_FN_EXPECTED`, `VIEW_FN_MISPLACED` | S | MO-11k (render props), RG-4c (a view an `.rx` component shows) | S-module-14, S-view-3 to S-view-7 |
| `NESTED_NOT_RENDERED` (new, 2026-11-23) | S | 09 MO-11i, MO-14f: a component a record nests others in (a factory's tree, a host declaration's view) renders none of its children — no `{props.children}`, no component the host renders through, itself or through the `.rx` components it applies (2026-11-25) | S-module-38, S-module-40 |
| `INSTANTIATION_NOT_BOUND`         | S   | E-9 / RG-6 | S-region-6 |
| `REF_GIVEN_ACCESSOR` (new, 2026-12-02) | S | 03 RG-6b: Solid's accessor `() => ({ … })` given where a JS row's parameter is `ref` and its type no function's (re-check 14's F3) | S-module-55 |
| `REF_PART_CALLED` (new, 2026-11-28) | S | 09 MO-10b: a call of a `ref` part of a result read by its parts, or of a name bound to one, which `.rx` reads as the value its accessor answers | S-module-52 |
| `SNAPSHOT_ARGUMENT`               | S   | E-10  | S-region-6 |
| `SNAPSHOT_INITIALIZER`            | S   | E-4 / DV-6 | S-surface-1 |
| `SNAPSHOT_KEPT`                   | S   | E-5a  | S-surface-6, S-surface-8 |
| `IO_IN_REACTIVE`                  | S   | IO-2 / R-io-3; 09 MO-8t (2026-11-25): a method whose row says `fn`, a method with no row whose declared type answers nothing or a promise (a declared value's too), a method of an io import; 02 SC-4b (2026-11-26): a handler the component is given, called in reactive scope; 04 R-io-5 (2026-12-01, 09 MO-15f): a `reads` call where its answer is kept — an equation that may compute again, a view, an effect's inputs (`IO_IN_FN` in a fn) — with why it is not `pure` | S-surface-1, S-module-42, S-view-10, S-module-54 |
| `ACTION_CALLED_IN_OWNED_SCOPE`    | S   | IO-2 / R-io-3; SC-4b: a handler the component is given, carried in a value or given to what calls it; R-io-3d: an io value followed through every form | S-check-1, S-view-10, S-check-9 |
| `IO_IN_FN`                        | S   | R-io-2 | S-check-1 |
| `REACTIVE_WRITE_IN_OWNED_SCOPE`   | U/S | W-2 (a statement position) / SC-3 (a statement-bodied closure in reactive scope) | S-core-1, S-check-1 |
| `WRITE_TO_NON_SOURCE`             | S   | W-1; ST-1 (2026-12-05): a path into a source the runtime holds whole (an element's, an instance's, a record that begins as `null`) | S-core-1, S-check-1, `compiler/test/confined.mjs` |
| `DRAFT_WRITE_OUTSIDE_DRAFT`       | S   | ST-3a | S-store-2 |
| `DRAFT_ESCAPES` (new)             | S   | 09 MO-10i: a library's draft is a place — named only in its own callback (not in a closure made there, nor after an `await`), handed only to a closure written at its setter's call, by a setter that is called by its own name | S-module-25 |
| `RESULT_AS_VALUE` (new)           | S   | 09 MO-10f: a prop whose type says which of its fields hold or fail is read a field at a time, never used as a value; 09 MO-10l: so is a JS result with a `ref` part that waits or fails (the same on a declared JS result's plain field is withdrawn, 09 MO-8r) | S-module-11, S-module-36 |
| `ASYNC_STORE_SETTER`              | S   | ST-3b | S-check-1 |
| `GUESS_OUTSIDE_HOLD`         | S   | AC-3 (an `effect`'s apply block: never an action, AC-1b; an action that starts nothing its guess would wait for, 2026-11-22) | S-check-1, S-infer-1 |
| `HELD_WRITE`                      | S   | AC-1c | S-infer-2 |
| `STALE_OWN_READ`                  | S   | AC-1d | S-infer-5 |
| `STALE_WRITE_BACK`                | S   | AC-1e | S-infer-6 |
| `STALE_CAPTURE`                   | S   | AC-1g | S-infer-7 |
| `STALE_NEXT_READ`                 | S   | AC-1h | S-infer-8, S-action-1 (after an `await`, round C1) |
| `AWAIT_THEN_CALL`                 | S   | AC-1m | S-action-10 (round D1) |
| `TWO_ASYNC_WRITERS`               | S   | AC-1m | S-action-10 (round D1) |
| `LATE_CALLBACK_WRITE`             | S   | AC-1n | `compiler/test/callbacks.mjs` (re-check 15; through a call, re-check 16) |
| `ACTION_ANSWER_HELD`              | S   | AC-1i: an action that declares what it answers, with a word in its own statements that makes its change outlive the call | S-answer-1 |
| `GUESS_ON_DEFERRED`          | S   | AC-3 / ST-5c (a deferred equation lags its truth, V-16) | S-guess-equation |
| `GUESS_WHILE_LOADING`        | S   | AC-3a (Solid's `OPTIMISTIC_WRITE_WHILE_LOADING`, at compile time) | S-guess-equation, check.rs unit test |
| `INVALID_REFRESH_TARGET`, `INVALID_AFFECTS_TARGET` | S | AC-4, AC-5 | S-check-1 |
| `REGION_ESCAPE`                   | S   | O-3, O-3a, O-3b | S-check-1 (seven shapes), S-module-1 |
| `UNSTABLE_LIST_IDENTITY`          | S   | ST-4b (narrow form: `map` into fresh records, unkeyed) | S-store-3 |
| `VIEW_NOT_SHOWN` (proposed, 2026-11-25) | S | RG-4c: a view a component is given (its children, a prop typed `View`) read as a value — kept by `peek` or a source, carried by a context, read by an effect or a handler, answered by a closure, held in a record or a list, given to a fn, kept by `pre`, given on to a prop whose declared type is a value's or a type parameter's (07 §2); children declared a type parameter. A view is a prop declared `View` where the type is read, under the names bound to it. It is shown, given on, named by a projection, or asked for (proposals/26). Also a context that holds a view (`context item: View`) read as a value, exported, or given what is no view of its type (proposals/27) | S-context-4, S-context-5, S-context-6, S-context-7, S-context-8 |
| `CONTEXT_NOT_FOUND`               | S   | RG-7b (over the static application tree; a context with a default is always found); MO-12b for a JS hook; MO-11u, for a component given to a fn declared `renders(H)`: on the line of the call, where no provision is above some application of H in the program | S-check-1, S-region-7, S-ai-feed, S-context-1, S-module-7, S-module-22 |
| `ROW_NARROWER_THAN_INFERRED`      | S   | CN-4a (checked only where a row is written); R-f-9 for `fails(…)` | S-check-1, S-fail-1 |
| `EFFECT_WRITES_OWN_SOURCE`        | S   | C-3 (directly or through equations; since 2026-11-30 default-deny: every function the apply mentions runs within the run unless a declaration says it runs later — `handler` —, a cleanup's computed write counts, and a read is fed through a second path of one object, 02 C-3 *One object under two paths*) | S-check-2, S-effect-paths, `ref/spellings.ts` |
| `UNHANDLED_FAILURE`               | S   | R-f-5 / CN-6a (over the static application tree; props where read, children where rendered); MO-11u, for a component given to a fn declared `renders(H)`, above every application of H | S-fail-1, S-fail-2, S-module-22 |
| `CATCH_NOT_ON_AWAIT` (new)        | S   | R-f-4: a `catch` after anything but an `await` (a failed value is shown by an `errored` region where it is read; 2026-11-19) | S-fail-1, S-catch-snapshot |
| `UNCAUGHT_ACTION_FAILURE`         | S   | R-f-6 / CN-6a (incl. a prop the action reads, checked at each application) | S-action-1, S-fail-2 |
| `NOT_AN_ERROR_CLASS`              | S   | R-f-1 | S-fail-1 |
| `WRITE_TO_NON_SOURCE` (MO-2)      | S   | MO-2a: an imported source is read-only | S-module-1 |
| `IMPORT_ROW_MISMATCH`             | S   | MO-4a: `pure` / `fails` on an `.rx` import; 09 MO-15f: `reads` on the import of a row written by hand that says io | S-module-1, S-module-54 |
| `MODULE_CYCLE`                    | S   | MO-5  | S-module-1 |
| `MUTATION_IN_PLACE` (new)         | S   | 02 W-1a: an Array's mutating method (since 2026-11-29 a typed Map's, Set's or Date's too) on an array that is the value of a source, an equation, a prop, a provision or a row (Solid: a signal's array pushed to, a store written outside its setter — silent, or a dev warning). Since 2026-11-29 (the second review) a row is what JavaScript's own operations hand out of the state too — a calling method's callback parameter, what `find` and `at` answer, an item of a shallow copy — and a path of a source whose shape nothing says is refused the methods as a list is Since 2026-11-30 default-deny (the third review): every expression says what its value may hold of the state, and what no rule proves the program's own — a spread of a row, an `entries` pair, a conditional, what a fn or a closure of the module answers, a list the rows were put into — is the state's; `ref/spellings.ts`. | guide/diagnostics.md, `bench/tasks/source-mutation`, S-mutation-rows, S-date-source |
| `DISPOSER_DROPPED` (new)          | –   | advisory (below): 02 EF-5a, a declared JS call whose result is `() => void`, dropped | guide/diagnostics.md, `bench/tasks/listener-cleanup` |
| `DUPLICATE_KEY` (new)             | S/R | 06 ST-4d: two rows of a keyed list written with one key (S); keys computed at run time are the data's (R: named on the console by the runtime in a development build, since 2026-11-24; unreported in production, as in Solid) | guide/diagnostics.md, `bench/tasks/duplicate-keys` |
| `EFFECT_LOOP` (new, 2026-12-01)   | R   | 02 C-3c: an effect whose apply ran 1,000 times in one turn of the page (`createApp({ effectLoopLimit })`) — a loop C-3 cannot see (a handler prop, another module's action, a setter JavaScript made, a dispatch in a helper, a callback a microtask delivers), which hung the tab. Reported by the runtime in both builds, as an error on the page's `error` event, naming the effect's module, line and inputs; the run past the limit is not made, the effect is owed one run in the next turn, and is stopped where that loops again. Not a checker's diagnostic: both checkers accept the program | guide/diagnostics.md, `compiler/test/loops.mjs` |
| `FALSE_WORD` (new, 2026-12-01)    | R   | 09 MO-15a: a row's word shown false by running, in a development build only — a `handler` or `listener(…)` callback called before the fn returns from an effect's apply or where a component is made, an `instantiates` call that answers a value (or plain data read from something live) or is made where a computation tracks, a `pure` fn (row or `import pure`) whose first calls answer otherwise for the same arguments; and (MO-15d) an equation or a view's call resting on a claimed `pure` call that, asked again after the page has had a turn, answers otherwise than what it holds (it went stale: configuration another export wrote, an instance a method changed). Reported once a word and a row on the page's `error` event, naming the word, the fn, its row and the fix; the program goes on. Production checks nothing (`__rt.word` answers the function). A row `rx-declare` drafted `pure` — from the reading of the call or, since 2026-12-01, from the summaries of who owns what is written (09 MO-15e) — is not watched: the summaries' refused twins (`test/words/cases.json`, `own/pure/*`) stand for it, and `rx-declare --why` gives the summaries' reason, file and line where `pure` is refused. Not a checker's diagnostic | guide/diagnostics.md, `compiler/test/words-dev.mjs` |
| `HOST_VIEW_STALE` (new)           | tools | 09 MO-14g: a host declaration derived from the router's tree (`//@ routes`) that has fallen behind it — refused by `rx-tsc`, `rx-verify` and a build; the dev server writes it again. Not a checker's diagnostic: the checkers read no router's file (08 CN-8) | guide/diagnostics.md, `bench/tasks/router-rx-routes`, `file-routes`, `start-mode` |
| `ENTRY_NAMED_IMPORT` (new)        | tools | 11 CP-4d: a JavaScript module imports a name other than `default` from an `.rx` module with no query — the build gives it the program's entry, whose one export is its default (`MISSING_EXPORT` in Rolldown), while TypeScript read the module's projection. Refused by `rx-tsc` (2026-11-29: it type-checked, and `vite build` failed). Not a checker's diagnostic: the checkers read no JavaScript importer | guide/diagnostics.md, `tooling/rx-language-server/test/tsc.js` |
| `DUPLICATE_WIRE_ID` (new)         | S   | 10 SV-5a: two declared error classes, in packages with no name, that would cross to the client under one identity (refused where the declarations are loaded) | `a_wire_id_does_not_depend_on_the_entry_and_two_classes_never_share_one` (crate, `ref/units.ts`) |
| `NOT_EXPORTED`, `MODULE_NOT_FOUND` | S  | MO-6a; MO-12a for an undeclared JS context | S-module-1, S-module-7 |
| `NOT_A_CONTEXT`, `CONTEXT_AS_VALUE` | S | RG-7a | S-context-1 |
| `SOURCE_CONTEXT`, `WRITE_TO_NON_SOURCE` (O-4) | S | O-4: a context is read beneath its provision; `context x: source T` withdrawn (RG-7c, 2026-10-31) | S-context-1 |
| `ROW_NARROWER_THAN_INFERRED` (RG-7e) | S | a provision wider than its context's declared rows | S-context-1 |
| `SERVER_CAPTURE`                  | S   | 12 SF-3: a server function names reactive state (by kind; through the fns it calls) | S-sf-1 |
| `SERVER_WRITE`                    | S   | 12 SF-4 | S-sf-1 |
| `SERVER_ONLY`, `CLIENT_IN_SERVER` | S   | 12 SF-5a, SF-5c | S-sf-1 |
| `CLIENT_QUESTION_UNHELD`          | S   | 10 SV-7b: a client question's reader with no `loading` above it on some path (Solid: `ASYNC_OUTSIDE_LOADING_BOUNDARY`, at run time) | S-server-3 |
| `CLIENT_NOT_AWAITED`              | S   | 12 SF-5b | S-server-3 |
| `STYLE_PLACEMENT`                 | S   | 07 CSS-1: a `<style>` off its view's top level, or a second one | S-surface-2 |
| `STYLE_SCOPE`                     | S   | 07 CSS-2a: a `<style>` names a class or an element type only another component of the module has — a rule that styles nothing | S-surface-19 |
| `DEAD_TYPED_BOUNDARY`             | S   | 04 R-f-4a: a typed `errored` whose content a catch-all inside it, with a fallback that cannot fail, takes whole | S-fail-11 |
| `UNTIL_PREDICATE`                 | S   | 06 AC-6: `until`'s argument is not a predicate `() => e` | S-action-2 |
| `HOOK_CALLBACK` (new)             | S   | 02 EF-7, EF-8: `onSettled`'s or `onFlush`'s argument is not a closure `() => { … }` | S-flush-1 |
| `SETTLED_CLEANUP_UNOWNED`, `IO_IN_REACTIVE` (EF-7, EF-8) | S | an `onSettled` callback returning a cleanup; either hook called in reactive scope | S-settled-1, S-flush-1 |
| `AWAIT_IN_EXPRESSION` (new)       | S   | 06 AC-1: an `await` inside an expression of imperative scope — a run suspends only at a statement (`await e`, `let v = await e`, either with a `catch`); 06 ST-5a: an `await` in the seed of a plain source, `source x := await …` (write `source x = …`, 2026-11-26) | S-await-1, S-check-5 |
| `GENERIC_CONTEXT` (new)           | S   | 03 RG-7a: a context's type is a generic function type (`context c: <T>(p: { item: T }) => View`) | S-check-5 |
| `FN_SHOWN` (new)                  | S   | 03 RG-4e: a declared `fn` or a function of the language shown as a child, `{f}` — Solid calls it as an accessor | ref/mutants/findings.json F13 |
| `TOP_LEVEL_MARKUP`                | S   | 09 MO-1c: markup at a module's top level — the view is `export default component App` | every scenario |
| `CONTENT_MODEL`                   | S   | 10 SV-7d: nesting the HTML parser restructures, across templates (component roots, branches, placed children) | S-server-4 |
| `IMPORT_ROW_MISMATCH` (SF-5)      | S   | `server`/`client` on an import that a `.d.rx` declares otherwise | S-sf-1 |
| `WIRE_VALUE`                      | S/R | 12 SF-6a: at compile time where the types are known (13 TY-5a), else at run time | S-sf-1, S-types-1 |
| `MISSING_AWAIT` (new)             | S   | 04 R-1a: an equation whose value may be a promise or a stream, which Solid's memo would consume; write `await e` (13 TY-5b) | S-types-1 |
| `TSnnnn`                          | S   | 13 TY-1: TypeScript's errors over the projection, on `.rx` lines | S-types-1 |

## The advisory rows (ruled 2026-10-23, in part)

(2026-11-22: the advisory tool's first row exists. The checker returns
`advice` beside its diagnostics — `rxc check` prints `advice CODE …`
lines and `--json` an `advice` list, `ref/check.ts` the same, and the
two are compared as the diagnostics are. Since 2026-11-29 the editor shows
it too: `rxc serve`'s `analyze` answers an `advice` list beside its
`diagnostics` (the native binary and the WebAssembly build alike), and the
language server publishes each as information (LSP severity 3), on its
statement, never as an error (`tooling/rx-language-server/test/run.js`,
whose check fails on the server before this change); rx-tsc prints it as a
warning, and fails no run on it unless the project asks (below). `ASYNC_WATERFALL`: in one
imperative run, an `await` of a question written after another's,
reading nothing bound since that one — the second waits for the first
for nothing; ask both and await them together, or make each an equation,
which Solid asks side by side. A *question* is a declared JS fn awaited
for what it answers: a `pure` one, or an io one whose answer the
statement binds (`let user = await loadUser(7)` — the row `rx-declare`
drafts for a loader is io, and a declaration nobody reviewed is no
reason to be silent). An io call awaited for nothing (`await save(a);
await notify(b)`) is a command, and anything else awaited (a promise in
a local) is unknown: each is a point of order — nothing after it is
held up by what came before it, since it may need what the command did.
The advice is given once for a question, on its own statement (a
statement has its line): it names the first question before it whose
answer it does not read, and a question told to move holds up none of
those after it (`a; b; c(a)` is one advice, on `b`). Where either fn is
io the advice says what it cannot know: that one may need what the
other did, which only a `pure` declaration rules out. S-await-1,
`bench/tasks/sequential-awaits`, the unit
`a_waterfall_is_advised_once_for_each_question`.
The second row, `SNAPSHOT_IN_EFFECT` (02 EF-1): an apply block's own
statement reads a changing value its effect does not take as an input —
once per effect, on the statement. S-check-2, `bench/tasks/effect-derived`.
The third row, `GUESS_AFTER_AWAIT` (06 AC-3): an action's first guess
written after a statement-level `await` — the guess is ahead of nothing,
and shows once that has answered — once per action, on the guess.
`bench/tasks/optimistic-todo`. `EFFECT_RELAY_TEAR` (02 C-3a) and
`DISPOSER_DROPPED` (02 EF-5a) are the fourth and the fifth. The sixth,
`PROBE_BESIDE_HELD_READ` (04 R-11, 2026-11-27): a computation — an
equation or a reader — that reads ahead (a `latest` or `pending?` outside
closures and `peek`, or a plain read of a name whose rows hold `lane`) and
reads plainly a source or equation that can be held: a source an action's
body writes (`:=`), a value whose rows hold `pending`, or an equation that
reads such a value plainly. Not advised: a name the computation probes
where the probe is always evaluated (not under a branch of `?:`, the right
of `&&`, `||`, `??`, or a `catch` answer), a name whose rows hold `lane`,
and a read under `pending? x ? … : e` (in `e`) or `pending? x || e` that can
be held only through what `x` is held through (`pending? cart ? "…" :
count` with `count` computed from `cart`: read only where `cart` is not
held). Once per computation, on its line. S-posture-1,
`guide/diagnostics.md`. The seventh and the eighth (2026-12-02, re-check
12 and the cold start): `ALIASED_STATE` (02 W-1a; retired 2026-12-04, round
H: a path write no longer reaches what another source holds, 06 ST-2a, so
there is nothing to advise — it advised:) — a source's list or
record, or a path of one, written by itself into a list or a record
another source is written (`history := [...history, items]`, or answered by an updater, `history := h => [...h,
items]`, re-check 15; written whole, `saved := items`, its items are kept and only a write below one of them is
advised), where the
first is also written along a path below what was kept (`items[0] := …`),
which changes what the second holds (an undo that puts it back puts back
the changed one) — on the write, with the copy to keep (`[...items]`; a
copy of each row where a row's field is written; kept through an action's
argument — `action keep(list) { past := p => [...p, list] }`, `keep(items)`
— it is advised at the parameter, `[...list]`, re-check 16's F3); and `UNSEEN_WRITE` (06
AC-1c) — a declared action's write before an `await` that it writes again
on every way to its end, never shown — on the write. `compiler/test/told.mjs`.
The ninth (2026-12-03, re-check 16's M5): `PENDING_NEVER` (06 AC-5) —
`pending? x` of a source that asks nothing, where every write of it in the
module is an action's after an `await` (or a guess) and no action says
`affects x`: the probe is never true, and the guide's table read as if a
write were enough. On the probe, with the statement to write (`affects x`),
the action and its line. Not advised where an action writes the source
before its `await` (a held write is pending: measured in both builds),
where a write is placed by nothing the checker reads (a plain handler's, a
closure's), or for an exported source. `compiler/test/callbacks.mjs`.)

The tenth (2026-12-04, round G, re-check 17's F1): `KEPT_ROW` (02 W-1a, 06
ST-4a) — a source written a row of a keyed source by itself (`selected :=
t`), where the keyed source is written whole somewhere: the row it keeps is
the row as it was, so a selection no longer follows an edit. With the edit
that keeps the key (`source selectedId: T["id"] | null := null`, `selected =
todos.find((r) => r.id == selectedId) ?? null`, `selectedId := t.id`),
printed only where it pastes whole (a typed source whose first value is
`null`, every write a row of that keyed source or `null`); not advised where
the row is read where the list is written again (a last value put back).
`compiler/test/aliasing.mjs`. Round H (re-check 18): a path write of the
keyed source counts as a whole one does (the row it keeps is left as it
was by either); a row picked through an equation over it counts; a write
that reads only the kept row's key is no put-back (a put-back is a whole
write whose value comes in part from the keeping source); and the edit
keeps the source's own empty value (`?? undefined` for `T | undefined`).

Round H's messages (re-check 18's C2, each pasted round after round in
`compiler/test/told.mjs`, the `h-` cases): `CONTEXT_NOT_FOUND` of a context
a package declares, used below a component the same declaration declares
(`<QueryClientProvider>` above a wrapper's `useQuery`), prints the row that
says it provides it, `extend component QueryClientProvider
provides(queryClient)`, and the project's declaration of the package it
goes in (`rx-types/@tanstack/solid-query.d.rx`), not a host declaration's
advice — nothing of one package: the context's declaration file and the
components the program imports from it. `PARSE` of a second `catch` (07
ruling 14) prints the nested `try`s as two edits, `try { try` in place of
`try` and `} catch` in place of `catch`, each with its line (a third
`catch` nests once more on the next round); it failed inside the second
body, `expected '}'`, with no fix. `UNBOUND` of `new Error(…)` prints the
call written with the error class and its own arguments (`Failed("no item
" + str(id))` in place of `new Error("no item " + str(id))`, with its line,
and the declaration where `Failed` is not declared); it printed `throw
Failed("…")`, a template.

*Where advice is said (2026-11-29).* Every surface that reports the
checker says its advice: `rxc check` as `advice`, the language server as
information, and `rx-tsc` as a `warning` on its line, after the errors —
the exit status unchanged, unless `--rx-fail-on-advice` (or the
tsconfig's `"reactivescript": { "failOnAdvice": true }`) makes each an
error. Until then `rx-tsc`, the one a CI runs, dropped it, and a CI never
saw an effect that derives state, a dropped disposer or a waterfall
(newcomer test 2, entry 4). Two rows were read again for that test, and
stay advice: `EFFECT_RELAY_TEAR` — commit f333b5d3 (2026-11-22) made it an
error, and 7068a057 (2026-11-24) returned it to this ruling (02 C-3a: an
apply's write is also how a source is synced into one a JS module owns,
which the checker cannot tell from a relay); and `DISPOSER_DROPPED` (02
EF-5a) — its evidence is a declared `() => void`, which does not say that
the function undoes anything (a follow-up the caller need not take is
typed the same), so an error would refuse correct programs on a type's
word. Both now reach a CI as warnings, and one that wants them refused
says so.

Under CN-1a no diagnostic is a warning (advice is, where a surface prints
it, above), so an S row is a compile error or it is not a diagnostic. `ASYNC_WATERFALL`, `HUGE_FAN_IN`, `HUGE_FAN_OUT`,
`WIDE_SCOPE_DEPS`, `SILENT_HOLD` (structural) and `UNTRACKED_ASYNC_HANDLER` (structural half) are **not errors** — they
are performance and shape advice about correct programs — and move to a
separate advisory tool that reads the same static graph and never fails a
build (the rustc/clippy split). `EFFECT_WRITES_OWN_SOURCE` is an error
(C-3); `EFFECT_RELAY_TEAR` (an effect copying one source into another — an
equation written the long way, with a one-instant tear, but also how a
source is synced into a JS-owned one) stays advisory (02 C-3a). `DYNAMIC_ASYNC_COMPONENT` is a type question for the type layer (13);
`UNRECOGNIZED_INSERT_VALUE` stays Solid's, at run time (13 TY-3b). `LOADING_ON_OUTSIDE_HOLD` was one; since 2026-10-30 (Ryan) it is an error, 08 CN-3e: the old content stays up with no sign of the wait, a silent hold, which is a defect, not advice. (`SERVER_WRITE` was one; 12 SF-4 makes it a row rule.)

## Parse errors that name a habit

Not Solid codes: a parse error (U by construction) whose line reads like JavaScript, React or Solid carries the code of
the habit and the `.rx` it most likely meant, appended to the parser's own message (`hint` in `ref/src/parse.ts` and
`compiler/src/parse.rs`; scenario S-parse-hints). Any other parse error is `PARSE`. Every code, here and above, has a
section with a fix in `guide/diagnostics.md`, and the compiler's tests check its examples.

| Code         | What it looks like                                       |
| ------------ | -------------------------------------------------------- |
| `JS_LOCAL`   | `const` / `let` / `var` in a component or at top level   |
| `JS_FUNCTION`| `function f() { … }`                                     |
| `JS_RETURN`  | `return <div>…</div>` in a component                     |
| `JS_API`     | `createSignal(…)`, `useState(…)`, … on a failing line, or `[a, b] = createStore(…)` when the module does not import that name (an imported one is its declared JS fn, 09 MO-10i) |
| `ASSIGNMENT` | `x = …`, `x += …`, `x++` where a write `x := …` was meant (W-1); an element or a field of a local (`a[i] = v` after `let a = …`), which `:=` does not write: the new list or record is printed, `let a2 = a.with(i, v)` (2026-12-02, re-check 13's b06) |
| `REACTIVE_WRITE_IN_OWNED_SCOPE` | `() => x := …`: the arrow needs a braced body (W-2, SC-3) |
| `MARKUP_AS_EXPRESSION` | markup where an expression is read: `c ? <b/> : <i/>`, `xs.map((x) => <li/>)`, `fallback={<p/>}` — named with `{if}`, `{for}`, `{view}` and a component given by name (2026-11-29) |
| `TEXT_AT_TOP` | text at a block's top level, before markup (`{if c { by <a/> }}`): inside an element or a fragment (2026-11-29) |
| `CALL_AT_TOP` | a call standing alone at a block's top level (`onSettled(…)`, `createEffect(…)`): `effect`, an equation or a handler (2026-11-29); a primitive called so (`createTimer(…)`) is bound, and the message prints the name, `timer = createTimer(…)` (2026-12-02, re-check 13's b08) |
| `TYPE_AS_NAME` | `type = …`: `type` begins a type declaration, so it names no value (2026-11-29; the message spoke of writing a source) |

Where the parse failed decides the code, so it must be where the program is wrong (2026-11-28). An arrow's `{ … }` body
that is neither a block nor a record is refused by the reading that got further into it: a handler's `let k = 1` and
then `n++` failed as a block at `n++` and as a record at `let`, and the record's failure was kept — `JS_LOCAL` on a
`let` that is in a handler. And `x++` is named however it fails: read as `x +` and a `+` that begins nothing (at the
second sign), or `x--` read as `x - -…` (at what follows the line). Both were found by solidjs/reactivescript#98
(3805aeb0); S-parse-hints.

## A message's spelling holds over the declarations programs import (2026-12-04, re-check 9's C2)

Every fresh sample of apps a review ran found a library shape where a printed
spelling did not parse, was not accepted, or was accepted and broke at
mount (re-check 9: an `instantiates` class row that dropped `new`, `extend
class C(...args: handler)` and `(source: { 0: handler })` as PARSE).
Fixing the shapes one at a time did not converge, so the property is held
over the corpus itself: `compiler/test/corpus.mjs` takes every row of a
function or a class in the benchmark's declarations — the drafts rx-tsc
writes for its install and the hand-written `.d.rx` of its tasks, coverage
and probes — and synthesizes, for each, the calls that meet each
declaration-related refusal: the call bound where the component is made
(`IO_IN_REACTIVE`, pasted three ways: `import pure`, `extend pure` or the
row's own word, `instantiates`), and a closure that writes, an expression
closure that calls an action and a closure that writes an effect's input,
at each place the row types a callback (a parameter, a field, an index
signature, an item of a list, the rest). Each message is pasted as printed
by the same appliers as `pasted.mjs` (compiler/test/paste-apply.mjs), until
both checkers accept; a suggestion fails where nothing in its backticks can
be pasted, where what it pastes does not parse or names no row, where the
same refusal stands after it, or where the program is not accepted at the
end. Every accepted program is compiled, and a class must be constructed;
a sample is run in Chromium, in both builds, over a stand-in package that
keeps each callback and calls it on an event. `compiler/test/corpus.json`
records the counts and each failure with its reason; `scripts/ci`'s
`corpus` step fails on a failure it does not record and on a recorded one
that passes (a ratchet). On 2026-12-04: 1,072 rows in 346 declaration
files, 4,626 trials, 3,510 of which meet their refusal, 3,988 suggestions
pasted. On ac97fe44's checkers 647 of the 3,510 failed: 553 an action called
in a closure, with no way through printed; 51 a printed `extend` row that did
not parse (`...args`, `{ 0: handler }`); 23 a class not constructed (R9-1); 15
a field printed as no row writes it (its `?` dropped, its types' names
expanded); 2 a `pure` row for a fn with a `draft` parameter, 3 a row printed
without its side or not found, 1 a paste that changed a field of the result.
After this round's fixes, 0; and the Chromium sample (40 trials, every
shape, the classes first) runs 40 of 40 — with ac97fe44's compiler 21 of 40
(a class's mount throws, and the rest are refused).

## A message's spelling is pasted (2026-12-03, re-check 8's C2)

A message that prints a way through prints one that works as printed: the
text in its backticks, put where the message says (a row in the file it
names, the import as the program writes it, a command, the program's own
line respelled), makes the program accepted by both checkers and rx-tsc.
It is a property of the tool, held over every code and not over the apps a
review met: `compiler/test/pasted.mjs` reads the codes off the sources of
both checkers and the language server (`pasted-cases.mjs` `inventory`),
and fails where a code whose message prints a spelling has neither a case
that pastes it nor a line in `OPEN` saying why not (a ratchet: an entry
that gains a case must come off). The declarations' codes are met in each
place a callee's row can be — a parameter, an options field, an index
signature, a class's constructor, a local module with a draft and without,
a package with types and without — and the respellings in the guide's own
`before` programs. Where a message cannot print a fix that works (the fix
is the program's intent: which name, which value, which region), it says
what to write in words and prints no spelling that would fail. Decided
with it: the io message prints the import whole (`import pure Fuse from
"fuse.js"`, `import pure { a as b } from "m"`) and the row by its export's
name, kind and file (`extend class default instantiates`, `export pure fn
makeFuse` in `./fuseglue.d.rx`, the words of an existing `extend` row); a
closure given to a JS fn's parameter names that parameter's `handler`; a row
that takes the rest says where the callback's parameter is written;
`rx-declare` with no types prints the rows to write by hand and makes the
folder `--out` names; and the editor's recovering parse (CP-8e) reports the
habit a failed declaration noted before its failure, as the strict parse
does (rx-tsc said "regular expression" where `rxc` said
`MARKUP_AS_EXPRESSION`).

## Where a diagnostic is

(2026-11-29; `spec/archive/positions-2026-11-29.md`, *Stage 2*.) A diagnostic has a **line** — the line it is said on,
the key every harness compares (`ref/mutants`, `ref/broken`, `ref/test262`, the benchmark's "on the line it wrote") and
CN-1a's line precision — and an **anchor**: the expression, name or node it is about, as a column on that line and the
place just past it. The node the checker walks is an anchor only where it starts on the diagnostic's line. A diagnostic
said after the walk about a node a record carries — a run finding's read, write or call, a component value where it is
given, a plain read beside a probe — is said on that node's line (2026-11-29, *Stage 2*'s leftovers: a run finding was
said on the run's line, a component given to JS on the call's, a host's view on its row's). Columns are 1-based UTF-16 units, a leading byte-order mark is none, and a `\r\n`'s `\r` is none (CP-8h);
an anchor is the node's span without the white space at its ends.

**Formats.** `rxc check` prints `file:line:col: error CODE [rule] message` for an anchored diagnostic and
`file:line: error …` for one placed on its line (a parse error was already `file:line:col`, where the parse stopped).
`rxc check --json`, `rxc serve` and the language server give `col` beside `line`, and `range` is the anchor's (start and
end, LSP's 0-based UTF-16 columns, byte `offsets`) — it was every node that starts on the line, which it still is with no
anchor; a parse error's `col` is where the parse stopped. The JSON a build and `rxc conform` write (and ref/'s
`Diagnostic`) has `col` and `end: { line, col }`. rx-tsc and the editor show `range`, so the squiggle is the name.

**Anchors**, by code (every code a scenario gives, and three on programs of their own: `ref/anchors/cases.json`, held to
both checkers by `ref/anchors/run.ts` and `compiler/tests/positions.rs`):

| anchor | codes |
| --- | --- |
| the name read | `UNBOUND`, `COMPONENT_AS_VALUE`, `CONTEXT_AS_VALUE`, `SERVER_CAPTURE`, `CLIENT_IN_SERVER`, `SERVER_ONLY`, `RESULT_AS_VALUE`, `VIEW_NOT_SHOWN`, `VIEW_FN_MISPLACED` (the mention of the prop), `LOADING_ON_OUTSIDE_HOLD`, `CLIENT_QUESTION_UNHELD`, `ASYNC_OUTSIDE_LOADING_BOUNDARY`, `UNHANDLED_FAILURE` (the reader), `STALE_OWN_READ` (the read after the write), `PROBE_BESIDE_HELD_READ` (the plain read) |
| the call | `IO_IN_REACTIVE`, `IO_IN_FN`, `ACTION_CALLED_IN_OWNED_SCOPE`, `ARGUMENT_COUNT`, `INSTANTIATION_NOT_BOUND`, `CLIENT_NOT_AWAITED`, `REF_PART_CALLED`, `REF_GIVEN_ACCESSOR`, `MUTATION_IN_PLACE`, `HOOK_CALLBACK`, `UNTIL_PREDICATE`, `SETTLED_CLEANUP_UNOWNED`, `DISPOSER_DROPPED`; R-io-3e's deferred hand-ons (a call that hands an action on); what the components given to a fn declared `renders(H)` let out (MO-11u: `UNHANDLED_FAILURE`, `CONTEXT_NOT_FOUND`, `ASYNC_OUTSIDE_LOADING_BOUNDARY`, `CLIENT_QUESTION_UNHELD`, judged at the program from the module's signature, which carries the call's anchor in the run that made it) |
| the argument | `SNAPSHOT_ARGUMENT` |
| the expression | `AWAIT_IN_EXPRESSION`, `CATCH_NOT_ON_AWAIT`, `PRE_OF_NON_REACTIVE` (`pre f`), `SNAPSHOT_KEPT` (the `peek`), `ASYNC_WATERFALL` (the second `await`), `ASYNC_STORE_SETTER`, `DRAFT_WRITE_OUTSIDE_DRAFT` (the `draft(…) { … }`), `REACTIVE_WRITE_IN_OWNED_SCOPE` (the closure), `DRAFT_ESCAPES` (the read or write of the draft), `CONTEXT_NOT_FOUND` (the `use`, or the call of a fn that uses it) |
| the statement | `WRITE_TO_NON_SOURCE`, `SERVER_WRITE`, `EFFECT_WRITES_OWN_SOURCE`, `EFFECT_RELAY_TEAR`, `GUESS_ON_DEFERRED`, `GUESS_OUTSIDE_HOLD`, `GUESS_AFTER_AWAIT` (the guess), `INVALID_REFRESH_TARGET`, `INVALID_AFFECTS_TARGET`, `REGION_ESCAPE` (the write that stores, or the closure passed), `SNAPSHOT_IN_EFFECT`; the write a run finding is about: `HELD_WRITE` (the first held write of the name), `STALE_WRITE_BACK`, `STALE_CAPTURE`, `STALE_NEXT_READ` (or the call of the action whose writes join the run); `TWO_ASYNC_WRITERS` (the second family's write, or its call of the helper that writes); `AWAIT_THEN_CALL` (the call after the `await`); `LATE_CALLBACK_WRITE` (the written value in the callback); `ACTION_ANSWER_HELD` (the `await`, `refresh`, `affects` or guess, or the call of the local closure that has it) |
| the declared name | `DUPLICATE_DECLARATION`, `SHADOWED_IMPORT`, `CYCLE`, `DUPLICATE_KEY`, `ROW_NARROWER_THAN_INFERRED`, `GENERIC_CONTEXT`, `SOURCE_CONTEXT`, `NOT_A_CONTEXT`, `SNAPSHOT_INITIALIZER`, `UNCAUGHT_ACTION_FAILURE` |
| an import's name, or `fails` | `NOT_EXPORTED`, `IMPORT_ROW_MISMATCH` |
| an import's path | `MODULE_NOT_FOUND`, `MODULE_CYCLE` (the string, with its quotes) |
| a class named | `NOT_AN_ERROR_CLASS`, `DEAD_TYPED_BOUNDARY` (`fallback(e: NotFound)`'s class) |
| markup | `UNKNOWN_COMPONENT`, `VIEW_FN_EXPECTED`, `TOP_LEVEL_MARKUP` (the tag name), `CONTENT_MODEL` (the misplaced element's tag, the text, or `{…}`), `STYLE_PLACEMENT`, `STYLE_SCOPE` (the word `style`), `UNSTABLE_LIST_IDENTITY` (the `for`), `FN_SHOWN` (`{f}`), `GUESS_WHILE_LOADING` and `UNGUARDED_SNAPSHOT` (the handler) |
| a component value | what a component lets out where something else renders it (`UNHANDLED_FAILURE`, `CONTEXT_NOT_FOUND`, `ASYNC_OUTSIDE_LOADING_BOUNDARY`, `CLIENT_QUESTION_UNHELD`, `VIEW_FN_EXPECTED`, `NESTED_NOT_RENDERED`): its name where it is given — to a JS fn that says nothing of where it renders it (MO-11s), as a JS component's prop (MO-11c), in a host declaration's tree (MO-14c: the host's view is applied by no text; an anchor on the row's own lines, the lowered factory call, is none) — or, given to a factory, the tag of the factory's component where it is applied (MO-11f, `<Router />`: each application is a place) |
| its line alone | `COMPONENT_AS_VALUE` of a component in a list, `VIEW_FN_MISPLACED` of a destructuring of the props: the walk is at the list, or at the destructuring's statement, on another line |

A code not listed is placed by the same rule: the node the checker walks when it says it, on its line.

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
