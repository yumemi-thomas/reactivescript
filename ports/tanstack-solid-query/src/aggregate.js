// A cache-derived aggregate (upstream cacheAggregate.ts, TanStack/query@8bd6698,
// MIT): a durable signal synced from cache events with an optimistic face,
// so a sync inside an action shows at once and survives the action's
// commit. Kept in JS: both writes are channel-owned (`ownedWrite`), and a
// hydrating mount must start from the server's empty value and sync in an
// effect, for hydration id parity.
import { replaceEqualDeep } from "@tanstack/query-core";
import { createEffect, createOptimistic, createSignal, isHydrating, onCleanup, untrack } from "solid-js";

const isServer = typeof window === "undefined";

function createCacheAggregate(subscribe, read, empty) {
  const hydratedMount = isHydrating();
  const [durable, setDurable] = createSignal(hydratedMount || isServer ? empty : untrack(() => read(empty)), { ownedWrite: true });
  const [value, setValue] = createOptimistic(() => durable(), { ownedWrite: true });
  const sync = () => {
    const next = untrack(() => read(untrack(durable)));
    setDurable(() => next);
    setValue(() => next);
  };
  let unsubscribe = null;
  const attach = () => {
    unsubscribe ??= untrack(() => subscribe(sync));
  };
  onCleanup(() => unsubscribe?.());
  createEffect(() => undefined, () => {
    if (hydratedMount) {
      attach();
      sync();
    }
  });
  if (isServer) return () => empty;
  if (!hydratedMount) attach();
  return value;
}

/** How many queries matching `filters` are fetching. */
export function fetchingCount(client, filters) {
  return createCacheAggregate(onEvent => client().getQueryCache().subscribe(onEvent), () => client().isFetching(filters?.()), 0);
}

/** How many mutations matching `filters` are pending. */
export function mutatingCount(client, filters) {
  return createCacheAggregate(onEvent => client().getMutationCache().subscribe(onEvent), () => client().isMutating(filters?.()), 0);
}

/** The states (or `select`ed values) of the mutations matching `options().filters`. */
export function mutationStates(client, options) {
  const result = () => {
    const opts = options?.() ?? {};
    return client().getMutationCache().findAll(opts.filters).map(mutation => opts.select ? opts.select(mutation) : mutation.state);
  };
  // Structural sharing keeps unchanged states referentially stable.
  return createCacheAggregate(onEvent => client().getMutationCache().subscribe(onEvent), prev => replaceEqualDeep(prev, result()), []);
}
