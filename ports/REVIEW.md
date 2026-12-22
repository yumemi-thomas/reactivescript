# Phase 1–3 review checks

## Adapter declarations and test process failures (findings 4 and 10)

From each of `tanstack-solid-query`, `formisch` and `tanstack-solid-router`, run
`node upstream.mjs` after installing the package's test dependencies. Leave
`ONLY`, `MODE`, `TYPES` and `SKIP_BUILD` unset for a full comparison.

The upstream TypeScript configurations can skip checking declaration files.
Each RX pass also runs [check-adapter.mjs](./check-adapter.mjs) against its
own `test/adapter.d.mts` with declaration checking enabled. The check appends
`Assert<false>` in memory and requires exactly one TS2344 at the appended
location. A skipped file, a broken assertion in the real file, or an assertion
helper that accepts false all fail the run. The extra pass checks the adapter
itself. It does not validate every third-party declaration.

Formisch and Router require Vitest to exit successfully and its JSON report
to indicate success on each side, even with `ONLY=rx`. Unfiltered runs also
check the pinned counts. Router checks the TypeScript process exit status.
The comparison still checks individual test names and outcomes.

| Pinned test set | Passed per implementation | Skipped per implementation |
| --- | ---: | ---: |
| Query | 298 | 2 |
| Formisch | 39 | 0 |
| Router client | 918 | 4 |
| Router server | 69 | 0 |

The initial review rerun matched all four sets with zero TypeScript diagnostics.
Formisch and Router reused their existing builds for that comparison. These
counts alone do not cover the additional lifecycle and navigation regressions.

## Mutation callbacks (finding 5)

The native Query port declares `mutationFn` as a handler. Both checkers now
allow a literal expression callback in a proven handler position to perform
I/O, just like a statement body. [S-module-61](../scenarios/S-module-61.md)
covers both JS and RX calls and rejects the equivalent tracked callback.
Query's native browser test verifies that the command actually saves the
submitted name. Running `npm test` in `tanstack-solid-query` includes this test.

## Router head elements and live Formisch props (findings 3 and 7)

Both packages now run the regression checks in `npm test`. After rebuilding,
the full comparisons matched 991 Router outcomes and 39 Formisch outcomes.
The native browser tests passed on fresh mounts and hydration.

- `npm run test:asset` in Router checks all four head tags, updates and
  disposal, and reuse of server CSS by an inline style placeholder. The
  lifecycle hooks register on the component owner. A ref only captures the node.
- `npm run test:props` in Formisch checks both the staged original and RX
  after `npm run test:upstream`. It retains a field's props object through a
  path change and checks the name and subsequent writes. A small JS helper
  supplies the live getter. An ordinary nested RX record still has snapshot
  semantics when captured.

## Commands with a union result (finding 6)

A returned function that may answer `void` or `Promise<void>` is a command.
[S-module-66](../scenarios/S-module-66.md) checks both union orders, rejection
handling and ordinary reads in both checkers. Calling the command while
rendering fails with `IO_IN_REACTIVE`.

## Tracker identity and draft lifetime (findings 1 and 8)

A shared-build rerun of `node ports/tracker/test.mjs` passed 25 checks.
The issue page remounts per issue and the board per project. A pending save
keeps its original issue and version. Going back restores the search input,
and finishing a creation preserves a newer draft with a different title.
Removing the route identity keys reproduces stale edits. A one-row RX region resets them on navigation and back.
The test also checks the role matrix, invalid moves, stale saves, and the
lifetime of event streams through sign-out.

## Conditional context arguments (finding 9)

The tracker rejects a call missing its Query client outside the provider
and accepts an explicitly supplied client. A separate compiler regression
in [S-module-67](../scenarios/S-module-67.md) checks that naming `null` or
`undefined` in a local equation preserves the missing-provider error through
aliases and a re-export.

[The installed instance test](tanstack-solid-router/test/instances.mjs)
checks both positional arguments and options fields. Without a provider,
`useRouterState({ router: props.router })` accepts a required, non-null
router. The server renders the supplied router's path. Omitted, optional
and possibly overwritten instances still require a provider.

## Router hydration (R-f)

The rebuilt Router's [native test](tanstack-solid-router/test/native.mjs)
counts requests at the server as well as calls in the browser. Hydrating
`/posts/2` makes no loader requests. A fresh mount, invalidation and
remount each make one request per matched loader. The router constructor and RX module setup
each prevent duplicate requests independently. Removing both protections
reproduces the two extra requests in development and production.
The port relies on `setSnapshotCapture` from the pinned Solid 2.0.6
signals package. Recheck this integration when upgrading Solid.

## Dropped rejections (finding 2)

The shared CLI, Node binding and language-server WASM reject all four
reported dropped promises and accept a synchronous handler. The reference
runtime control (`cd ref && npm run test:rejections`) invokes each emitted
button handler in the string renderer, rejects its save with a known error
object and checks which failures reach Node. CI runs this alongside the
compiled scenarios. The review cases cover an action alias as a handler,
a block returning a promise, a conditional expression and a call through
an alias. The expanded controls also exercise returned actions, shadowed
locals, conditional aliases and intervening awaits. In particular, a save
that rejects while another request is pending must already have a handler.
The spread and shadowing review ran 38 unhandled and 18 handled cases,
including short-circuit operators, destructuring, bound actions, sibling
branches, spread overrides and actions passed through components.
Twenty additional checks exercised both signature printers against both
checkers. A relocated
package must recognize its own error class and reject a same-named local
class, including through aliases and factories.

[S-module-28](../scenarios/S-module-28.md) also checks JavaScript component
props and function arguments that take a callback returning `void`.
A rejecting action passed to either can lose its failure. An RX wrapper
must catch the failure or pass the action to a host that takes the promise.

## Independent recheck

Three additional runtime controls cover actions that return a marked promise,
return an action that later reaches a commit point, or return an action that
rejects after that commit. Before the runtime fix all three stalled. In each
case the waiting caller now releases its held writes and receives the result
or rejection.

A caller that starts waiting after an earlier commit keeps its own writes
held until completion or the next commit. Six additional runtime controls
check both outcomes for direct, returned and awaited actions. Before the
fix, both wrappers showed an intermediate state to the late caller.

Nested module setup now leaves snapshot capture suspended until the
outermost host finishes. The nested control in
[ssr-module-host.mjs](../compiler/test/ssr-module-host.mjs) reproduced
the bug in development and production.

For conditional providers, a literal index follows the same field as a dot.
A dynamic index cannot prove an instance is present. Two new installed
consumer controls cover an optional prop and an explicitly absent field.
A third checks a missing field on an options object defaulted with `??`.
[S-module-67](../scenarios/S-module-67.md) also covers `||` and chained
aliases of a factory with a nullable result.

## JavaScript consumer checks

The Query test adapter now unwraps the accessor returned by the generated
`useQueryClient` factory. Its [ABI test](tanstack-solid-query/test/abi.mjs)
checks that the caller receives the exact client passed as an argument or
supplied by `QueryClientProvider`. The upstream missing-provider test alone
could not detect a successful call returning a function instead of the client.

## Installed TypeScript declarations

The rebuilt Query, Formisch and Router ports matched all 1,330 upstream
outcomes, including six upstream skips. Each adapter's negative control
failed as intended. The tracker passed 25 checks on these installed builds.

The [shared package test](check-split.mjs) copies the declarations into a
temporary consumer outside the workspace. It links only declared dependencies
and peers, then checks the package and its SSR entry points with library
checking enabled. The assertion covers diagnostics in the consumer and
copied declarations. Removing the direct link to `seroval` reproduces TS2307
in Router's server declaration. The builder also rejects an undeclared
dependency visible only in a public type, even when a hoisted copy resolves.

The [ABI suite](../compiler/test/abi.mjs) exercises the TypeScript 6.0.3
aliased re-export crash and invalid namespace reads. The JavaScript-facing
declaration explicitly lists each type-only export. Plain TypeScript now
reports the invalid call through an alias as TS1362. The reference type
runner and both projection paths exercise the split entry in
[S-module-64](../scenarios/S-module-64.md).

## What crosses a callback boundary

The checker needs two separate answers. If **any** possible host discards the
callback result, a rejecting action could leave an unhandled rejection. If
**every** possible host discards the result, the emitter can safely return
`undefined` from the callback. Treating those conditions as identical lost
real values when the host was selected at run time.

The [integration test](integration/test.mjs) calls a host with a discriminated
options record, chooses a host with a conditional, and uses a callback with
an intersection type. In Chromium the hosts must receive 41, 42 and 43.
A fourth, definitely void position must receive `undefined`. Choosing
between a list host and a tuple host must preserve 45 for the tuple.
A non-void handler alias in the reading branch must preserve 46.
The test also
registers an action, gets its registered callback back from the host, and
removes it. Wrapping the returned callback again leaks the registration.
The probes run after hydration, fresh mount and remount in both builds.

The [draft tests](../compiler/test/drafts.mjs) check the other side of that
distinction. A Solid setter can use the updater's return value to replace the
store. Its callback can borrow the live draft only during that call. A
revocable proxy makes an escaped draft observable even if the underlying
store would otherwise remain usable. Both mutable and readonly result
tuples must preserve that protection.

## One-shot and watch checks

The [watch suite](../tooling/rx-language-server/test/watch.js) changes
declarations while the compiler is running and compares results with a new
one-shot process. It covers declarations next to JS, installed package
signatures, and verification inputs. The [tooling README](../tooling/rx-language-server/README.md)
lists the cases that still need a restart or another rebuild.
