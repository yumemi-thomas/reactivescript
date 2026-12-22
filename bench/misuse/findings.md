## Summary

- **Reviewed declarations, 230 cases:** RX names 102 (44%), TypeScript 43 (19%), both 13, so 132 (57%) are reported
  by one or the other; RX alone sees 89 that TypeScript does not, TypeScript alone 30. The 98 misses were all run:
  60 silently wrong (a behaviour check the control passes fails, nothing reported), 7 runtime errors, 3 development
  warnings with wrong behaviour, 26 with no difference the drive could observe, 1 whose probe is invalid on this stack
  (q15) and 1 that does not build for a reason the line rule does not count (t49).
- **Misses by category:** query keys and stale data 23 of 27, identity and drafts 18 of 28, props 15 of 44, async
  errors 11 of 29, callbacks 9 of 10, initialization 8 of 26, timing 5 of 34, SSR 4 of 7, providers 3 of 16,
  cleanup 2 of 9. Providers, timing, cleanup and initialization are mostly reported; most misses are in what only the
  library knows (keys, controlled props, route configuration).
- **Controls:** 60 legitimate variants. In reviewed mode, 2 get an RX diagnostic (qc09, tc08: candidate false
  positives, below), none a TypeScript error; one (rc06) hangs at runtime with no diagnostic (finding 4).
- **Generated declarations:** no app's control compiles (9–25 RX diagnostics each, from hooks drafted as commands), so
  nothing can run. Of the 74 cases RX "catches" there, 26 carry only codes the failing control already has; the
  other 48 compare with 102 reviewed. TypeScript is unchanged (43): the drafts come from the same `.d.ts` it reads.
- **Reproducibility:** the benchmark was run twice in full, into `.out` and `.out/b`, with the same compiler snapshot
  (rxc-6dba3f1f477f). `node lib/compare.mjs .out .out/b`: all 580 rows (230 cases and 60 controls in each of 2 modes)
  have the same RX codes, TypeScript codes and runtime outcome.

## Findings and recommendations

Ranked by what a fix would buy (cases it covers × the harm when they run) and by how safely RX could refuse the mistake
without refusing legitimate code. Each one has a repro in `repros/` (checked by `node bench/misuse/repros/check.mjs`)
and the benchmark cases that show it in a real app. "Accepted" means `rxc check` reports nothing.

### Catchable safely

**1. A dropped promise of a JS command that declares `rejects(…)`** (f19, k21, p21, t16, r39).
REJECTION_DROPPED (R-f-6) refuses a dropped call of an RX *action* that declares `rejects(…)`
(`repros/unawaited-rejecting-command/via-action.rx`), but the same drop of a JS function whose `.d.rx` row says
`rejects(Refused)` is accepted: as a statement in an action (`in-action.rx`, its `try/catch` never sees the refusal),
directly in a handler (`in-handler.rx`), or kept in a local that is never awaited (`local-never-awaited.rx`, the
form the guide lists for actions). In the apps this is the most common unreported failure: f19, k21, p21 and t16 put
the server's refusal on the console as an unhandled rejection while the page says "saved" (runtime-error in each);
r39 is the same drop in the router app (its drive saw no difference, since the save it makes succeeds). The declaration already states that the promise rejects, so the rule
is R-f-6's, applied to declared JS rows. Rows without `rejects(…)` are not affected: solid-query 6's `mutate` (which
routes its rejection into state and is safe to ignore) stays accepted. r26 (`signIn` declared without `rejects`, not
awaited before navigating) is an ordering mistake this does not cover.

**2. A statement that names a function and does not call it** (r33, t50).
`return () => { stop }` in an effect's cleanup (r33: the history listener outlives the page) and
`onClick={() => { props.onCycle }}` (t50: the click does nothing) are accepted
(`repros/named-not-called/cleanup.rx`, `handler.rx`; `called.rx` is the intended program). An expression statement
whose whole value is a function-typed name or member path has no effect in any program; refusing it cannot reject
working code, and the fix (`stop()`) is the obvious one. TypeScript does not report it either (no `TSnnnn` on either
case).

**3. In-place mutation of an imported JS constant while the view computes** (k27; contrast t35).
MUTATION_IN_PLACE refuses `statuses.sort()` on a value exported by an RX module (t35, `repros/js-const-mutation/
imported.rx`, `native.rx`), but `roles.reverse()` on a constant exported by a JS module is accepted, whether its
`.d.rx` row has a type or not (k27, `untyped.rx`, `typed.rx`). A module constant is shared state whatever language
declares it: reversing it in the view reorders it for every reader on every recomputation. The safe scope is the
reactive one (view, equations): in a handler or action a JS module may own a mutable structure on purpose.

**4. A `peek` seed of a value that is pending in an ancestor's `await`, with no loading boundary between them**
(f22; the control rc06 hits it too).
`source seed := peek(props.name)` in a child whose prop comes from the parent's `await`, with the only loading
boundary above the parent, is accepted and never renders: the page stays on the outer fallback
(`repros/peek-seed-under-await/hangs.rx`; `works.rx` adds a boundary inside the awaiting component and renders). The
same seed inside the awaiting component is accepted and the errored boundary shows Solid's
PENDING_ASYNC_UNTRACKED_READ (`same.rx`). This is what rc06 does: a legitimate "seed the edit box once" control that
hangs at runtime with no diagnostic (it is counted as a runtime control failure, not a false positive). RX already
tracks both what is pending (the `await`) and where the boundaries are (ASYNC_OUTSIDE_LOADING_BOUNDARY); a peek of a
pending value is a read that needs a boundary below the await, and the message can name `works.rx`'s fix.

**5. rx-tsc's TY-6 cannot read the compiler's own library signatures** (the tracker's baseline).
In the tracker every `dist/*.d.rx` that `rxc build --lib` prints (MO-3 signatures: `export statuses`,
`uses(rxdep0/./api.d.rx#router, …)`, `shape(…)`, `value({…})`, `drops([…])`) is reported by rx-tsc as
DECLARATION_MISMATCH "line 2: expected ')' …" (14 rows in reviewed mode, none of them TypeScript), while `rxc check`
reads them. TY-6 checks hand-written declarations of JS; a compiler-printed signature should be skipped (it says
`— signature (09-modules MO-3)` on line 1) or parsed with the signature grammar. Until then every app on a built RX
library starts its TS view with rows nobody can act on. (One further row is a real mismatch in the router port's
`api.d.rx`: `(warn: boolean) => AnyRouter` against `__decl_contextRouter`.)

**6. The drafter keeps a reserved parameter name.** `export const later: typeof setTimeout` is drafted as
`export fn later(handler: any, timeout?: number, ...arguments: any[]): number`; TypeScript refuses `arguments` as a
parameter name in a module, and TY-6 reports the draft as DECLARATION_MISMATCH "Invalid use of 'arguments'" (the
primitives app's generated `host.d.rx`; `repros/draft-reserved-param/draft.cjs` prints the row). Renaming a reserved
parameter (`args`) when drafting is a one-line fix.

### Declarations

**7. Generated drafts cannot compile any of the six apps, and lose exactly the catches the missing words carry.**
In generated mode every control fails `rxc check` (see the totals table): the drafts declare every hook `fn` (io) with
`any` results and leave the words as TODOs, so calling `useQuery`, `createForm`, `makeTimer`, … in a component body is
IO_IN_REACTIVE / REACTIVE_WRITE_IN_OWNED_SCOPE / ACTION_CALLED_IN_OWNED_SCOPE. Nothing in that mode can be run, and
every "catch" whose code the failing control already has is the same false positive on the edited line (marked "the
control's own code" in the tables). The reviewed-only catches map one-to-one onto words the drafts' TODOs ask for:
`uses(ctx)` → CONTEXT_NOT_FOUND (q01, q03, r01, r02, k01–k05, t01, t02), `instantiates` → INSTANTIATION_NOT_BOUND (p06,
p22, p32), `key`/`pending` → KEY_MISSES_INPUT (q05, q06), `rejects`/`pending fails` → UNHANDLED_FAILURE (q20, r21),
`renders(later)` → ASYNC_OUTSIDE_LOADING_BOUNDARY (r22), component rows → COMPONENT_AS_VALUE (r06, r07). The native
RX packages (the ports, the tracker's packages) are identical in both modes, and most of the tracker's catches inside
them (t15, t18–t21, t35, …) do not move; t01, t02 and t31 do, because in generated mode the tracker's `features`
package no longer builds (its drafts for valibot and the domain's JS fail its own check), so the app reads no
signature for it (MODULE_NOT_FOUND) and the context and failure facts it carried are gone. What the comparison says: a draft is a review list, not a declaration; the
reviewed words are what the detection rests on. The `rx-declare --run --dom` probe (which wrote the reviewed
Kobalte `handler`/`provides` rows here) is the tool that closes part of the gap; measuring it as a third mode would
tell how much.

**8. A method answering a value is a read unless the declaration says `io` (S-module-69), and nothing asks.**
The reviewed Query declaration first omitted `io` on `mutate`, `refetch` and `setQueryData`; with it missing,
`thing.run(name)` (a command answering a promise) is accepted while the view computes (`repros/promise-method-in-view/
promise.rx`; `void.rx`, the same command answering nothing, is IO_IN_REACTIVE; `io/promise.rx`, with `run: io (…)`,
is refused). A method whose declared result is a `Promise` is almost never a read: a declaration check (or a draft
TODO) asking for `io` or `pure` on such methods would have caught the omission at review.

### Outside RX's reach (library semantics, JS configuration)

These misses are real (most are silent-wrong at runtime: see each app's table) but a rule for them would be a rule
about one package's API, which the project's scope excludes, or they live in JavaScript RX does not check:

- **Query keys and invalidation across call sites** (q08–q12, t23, t24) and **"re-ask after a write"** (r19, r20, k23,
  k24, p38, t14, t25): which key or question a write should refresh is the library's and the app's knowledge.
- **Controlled components without their change callback, `default…` vs controlled props** (k13–k17): Kobalte's
  controlled/uncontrolled pairs. A generic `.d.rx` notion of a value/onChange pair could carry it without a
  package-specific rule; that is a declaration-language feature, not a checker rule.
- **Route tree and route options** (r03–r05, r12, r15, r40, t07, t08, t13, remountDeps in r34, t04, t05): TanStack
  Router's types report some (TS column); the rest are configuration values.
- **Identity across a changing prop** (q16, f23, p36): RX's keyed rows (`for k in [id]`) are the fix the guide gives,
  but nothing distinguishes a component meant to follow its prop from one meant to restart.
- **Server/client configuration in JS** (t10, t11, t12: the tracker's client and history are made in `client.js` /
  `history.js`). t03 and q35 (one Query client at module scope) showed no leak: solid-query 6's provider clears the
  client when a server render ends (`build/index.js`, the provider's server `onCleanup`), so the classic shared-cache
  leak does not happen here.
- **q15** (optimistic `setQueryData` in `onMutate`) is not a valid case on this stack: solid-query 6 runs `onMutate`
  inside `mutate`'s action, so even the correct control shows no optimistic row (see the case's note).

### What the controls show

Valid controls were compared before any case was counted. In reviewed mode every app's control is RX- and TS-clean
and passes its drive. Two reviewed controls get an RX diagnostic, both candidate false positives:

- **qc09** (the detail's draft seeded once with `peek(todo.data.title)`, the form the guide recommends for a seed):
  UNGUARDED_SNAPSHOT on the rename button, "draft can fail: the click then throws". If the todo fails, the seed throws
  while the component is set up and the button never exists, so the click cannot see the failure; the fix the
  message asks for (a region around the button) is harmless but not needed.
- **tc08** (the app's `client = makeClient(peek(QueryClient))` written as `cls = peek(QueryClient)` then
  `client = makeClient(cls)`): SNAPSHOT_KEPT, "`peek QueryClient` is kept where it is read, but QueryClient is imported
  and can change". The inline form, the same snapshot taken once in the same component, is accepted; naming the
  expression changes the verdict, and the fix the message offers (`source saved := peek QueryClient`) is a source for
  a value nobody writes.

One control fails at runtime with no diagnostic: rc06, the peek-seed hang of finding 4. Five controls first measured
as failures were flaws in the control (each changed observable behaviour: qc05 dropped an invalidation, qc10, fc04 and
rc08 replaced or moved the error handling, fc01 changed the filled value); they were fixed and re-measured, and the
report lists the one merged re-measurement. No control has a new TypeScript error in either mode.
