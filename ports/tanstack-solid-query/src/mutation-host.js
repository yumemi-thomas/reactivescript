// Interop for useMutation (mutation.rx): query-core's Mutation object, the
// live counters a mutation in flight reports, and the promise contract of
// `mutate`. Adapted from packages/solid-query/src/useMutation.ts at
// TanStack/query@8bd6698 (MIT, see NOTICE).
import { noop, shouldThrowError } from "@tanstack/query-core";
import { createMemo, createOptimistic, createRenderEffect, onCleanup, untrack } from "solid-js";
import { clientOf } from "./context.js";

const isServer = typeof window === "undefined";

/** The hook's client: an explicit one wins over the context (context.js, where its context read is declared). */
export { clientOf };

/**
 * Tracks the mutation in flight: its failure count, failure reason, pause
 * state and submit time change while the action holds, so they are read
 * from the cache entry, re-read on each of its cache events.
 */
export function mutationTracker() {
  let active = null;
  // The last mutation started. Its failure count and reason stay readable
  // after it settles, as upstream's rendered values do (its getters are not
  // re-run at settle; these fields are memos that are).
  let last = null;
  let unsubscribe = null;
  // These counters change while the action holds its writes. Their version
  // is optimistic so a bump made during the action shows at once: the fields
  // over it are memos in mutation.rx, which upstream's getters were not.
  const [version, setVersion] = createOptimistic(0);
  if (!isServer) onCleanup(() => {
    unsubscribe?.();
    unsubscribe = null;
  });
  const read = (f, mutation = active) => (version(), f(mutation?.state));
  return {
    // A rapid re-mutate replaces the previous flight's listener.
    begin(client, mutation) {
      active = mutation;
      last = mutation;
      if (isServer) return;
      unsubscribe?.();
      unsubscribe = client.getMutationCache().subscribe(event => {
        if ("mutation" in event && event.mutation === active) setVersion(v => v + 1);
      });
    },
    end(mutation) {
      if (active !== mutation) return;
      active = null;
      unsubscribe?.();
      unsubscribe = null;
    },
    clear() {
      last = active;
      setVersion(v => v + 1);
    },
    get failureCount() { return read(s => s?.failureCount ?? 0, last); },
    get failureReason() { return read(s => s?.failureReason ?? null, last); },
    get isPaused() { return read(s => s?.isPaused ?? false); },
    get submittedAt() { return read(s => s?.submittedAt ?? 0); },
  };
}

/**
 * Builds the cache entry. Options-level callbacks are stripped: the hook runs
 * them itself, inside its action, so their cache writes land with its settle.
 */
export function buildMutation(client, options) {
  return client.getMutationCache().build(client, {
    ...options, onMutate: undefined, onSuccess: undefined, onError: undefined, onSettled: undefined,
  });
}

export const execute = (mutation, variables) => mutation.execute(variables);
export const submittedAt = mutation => mutation.state.submittedAt;

/** A callback's failure is reported, as upstream does, without failing the settle. */
export function report(error) {
  void Promise.reject(error);
}

/**
 * `mutate`: the action's promise, which rejects with the failure (its
 * `rejects(Error)`). Ignoring it surfaces no unhandled rejection, as errors
 * also land in state.
 *
 * On the server an RX action does not run (SV-2). Upstream drains the same
 * steps there without reactive bookkeeping, and so does `drain` below: the
 * callbacks and their failure routing are the action's (mutation.rx), with
 * no state written. `rejecting` itself never calls into `options`; `drain`
 * reads it untracked when `mutate` is called and runs its callbacks (and
 * core's `mutationFn`, `retry`, …) only from a later microtask.
 */
export function rejecting(run, client, options) {
  return variables => {
    const promise = isServer
      ? drain(untrack(client), untrack(options), variables)
      : run(variables);
    promise.catch(noop);
    return promise;
  };
}

async function drain(client, opts, variables) {
  // Every user callback runs after this turn: `mutate` may be called inside a
  // computation (a server render reading it), and a handler run there would
  // write in tracked scope. The `.d.rx` row's `handler` rests on this await.
  await null;
  const context = { client, meta: opts.meta, mutationKey: opts.mutationKey };
  if (opts.onMutate) await opts.onMutate(variables, context);
  const mutation = buildMutation(client, opts);
  const fail = async error => {
    try { if (opts.onError) await opts.onError(error, variables, undefined, context); } catch (e) { report(e); }
    try { if (opts.onSettled) await opts.onSettled(undefined, error, variables, undefined, context); } catch (e) { report(e); }
    throw error;
  };
  let result;
  try { result = await mutation.execute(variables); } catch (error) { return fail(error); }
  try {
    if (opts.onSuccess) await opts.onSuccess(result, variables, undefined, context);
    if (opts.onSettled) await opts.onSettled(result, null, variables, undefined, context);
  } catch (error) {
    return fail(error);
  }
  return result;
}

/** Rethrows a settled error into the nearest Errored when throwOnError asks for it. */
export function throwOnError(state, options) {
  createRenderEffect(() => {
    const s = state();
    if (s.status === "error" && shouldThrowError(untrack(options).throwOnError, [s.error])) throw s.error;
  }, () => {});
}
