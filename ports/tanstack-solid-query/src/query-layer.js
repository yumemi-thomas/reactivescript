// The query read layer: query-core observer lifecycle, cache-event version
// tracking, hydration priming and the data/meta projections. Adapted from
// packages/solid-query/src/useBaseQuery.ts at TanStack/query@8bd6698 (MIT,
// see NOTICE). It stays JavaScript because each part is interop with an
// engine RX does not model: query-core's mutable observer and cache, Solid's
// hydration registry (`takeHydrationValue`), positional hydration ids, and a
// store projection whose reconcile key comes from the options at run time.
// The result surface (status flags, derived booleans, infinite-page flags)
// is composed in query.rx from what this layer exposes.
import { InfiniteQueryObserver, QueryObserver, hydrate, noop, shouldThrowError } from "@tanstack/query-core";
import {
  NotReadyError, createMemo, createProjection, createRenderEffect, createSignal, isHydrating,
  isPending as isValuePending, latest, onCleanup, resolve, runWithOwner, untrack,
} from "solid-js";
import { takeHydrationValue } from "@solidjs/web";
import { HYDRATION_KEY_PREFIX, useQueryClient, useIsRestoring } from "./context.js";

const isServer = typeof window === "undefined";

// A read of a pending-idle query parks on a promise that never settles: it
// suspends into the nearest Loading boundary until the query starts fetching.
const NEVER = new Promise(noop);

function metaFrom(state) {
  return {
    dataUpdateCount: state.dataUpdateCount,
    dataUpdatedAt: state.dataUpdatedAt,
    error: state.error,
    errorUpdateCount: state.errorUpdateCount,
    errorUpdatedAt: state.errorUpdatedAt,
    fetchFailureCount: state.fetchFailureCount,
    fetchFailureReason: state.fetchFailureReason,
    fetchStatus: state.fetchStatus,
    isInvalidated: state.isInvalidated,
    status: state.status,
  };
}

/**
 * Builds one query's read layer under the current owner.
 * @param options accessor of the hook's options
 * @param queryClient accessor of an explicit client, or of undefined
 * @param infinite whether the hook is `useInfiniteQuery`
 */
export function queryLayer(options, queryClient, infinite) {
  const Observer = infinite ? InfiniteQueryObserver : QueryObserver;
  // `_type` stamps the cache entry as infinite before the pull path can
  // build and fetch it (see upstream useInfiniteQuery).
  const input = infinite ? createMemo(() => ({ ...options(), _type: "infinite" })) : options;
  const client = createMemo(() => useQueryClient(queryClient?.()));
  const isRestoring = useIsRestoring();

  // The latest computed hash and options, including holds where the memo's
  // committed face still serves the previous options.
  let latestHash;
  let latestOptions;
  const defaultedOptions = createMemo(() => {
    const defaulted = client().defaultQueryOptions(input());
    defaulted._optimisticResults = isRestoring() ? "isRestoring" : "optimistic";
    if (isServer) {
      defaulted.retry = false;
      defaulted.throwOnError = true;
    }
    latestHash = defaulted.queryHash;
    latestOptions = defaulted;
    return defaulted;
  });

  // The observer is a lifecycle and policy engine only: registering it pins
  // the query, engages mount-fetch policy, refetchInterval and focus and
  // reconnect refetches. Its notifications are ignored.
  let observer = untrack(() => new Observer(client(), defaultedOptions()));
  let lastAppliedHash = observer.options.queryHash;
  createRenderEffect(() => defaultedOptions(), opts => {
    lastAppliedHash = opts.queryHash;
    // Applying options can start a fetch, and the query function then runs
    // inside this effect callback. Its reads are inputs of the key (the key
    // is what refetches), so they are read untracked, on purpose.
    untrack(() => observer.setOptions(opts));
  });

  const hydratedMount = isHydrating();
  // One version signal per hook, bumped by cache events for this hash. A
  // compute that reads through `query()` can create the entry itself, so the
  // write is channel-owned (`ownedWrite`).
  const [version, setVersion] = createSignal(0, { ownedWrite: true });
  // Whether this hook's serialized entry has been applied (or found absent).
  const [primed, setPrimed] = createSignal(!hydratedMount, { ownedWrite: true });
  const onCacheEvent = event => {
    if (event.query.queryHash === lastAppliedHash || event.query.queryHash === latestHash) setVersion(v => v + 1);
  };

  let observerSub = null;
  let cacheSub = null;
  let disposed = false;
  let shouldAttach = false;
  let activeClient = untrack(client);
  // The entry last read at the current hash: the fallback when the cache no
  // longer holds it, so a removal is not resurrected by the next read.
  let lastQuery;

  const attach = () => {
    if (!disposed && !observerSub && !untrack(isRestoring)) {
      shouldAttach = true;
      // Subscribing runs the mount fetch, here inside an effect callback (see
      // the options effect above): the query function's reads are untracked.
      observerSub = untrack(() => observer.subscribe(noop));
    }
  };

  // Client re-pointing, called from the tracked `query()` read so it creates
  // no reactive node of its own (hydration ids are positional).
  const syncClient = c => {
    if (isServer || c === activeClient) return;
    activeClient = c;
    lastQuery = undefined;
    cacheSub?.();
    cacheSub = c.getQueryCache().subscribe(onCacheEvent);
    observerSub?.();
    observerSub = null;
    observer = new Observer(c, untrack(defaultedOptions));
    if (shouldAttach && !disposed && !untrack(isRestoring)) observerSub = untrack(() => observer.subscribe(noop));
  };

  // Hydration priming: the provider serialized each query this request
  // touched under `sq:<queryHash>`; reconstruct the cache entry with
  // query-core's hydrate() so staleness policy stays honest.
  const prime = entry => {
    if (entry != null && typeof entry === "object" && (entry.t ?? 0) > 0) {
      const c = untrack(client);
      const opts = untrack(defaultedOptions);
      runWithOwner(null, () => hydrate(c, {
        mutations: [],
        queries: [{
          queryKey: opts.queryKey,
          queryHash: opts.queryHash,
          dehydratedAt: entry.t,
          ...(opts.meta && { meta: opts.meta }),
          ...(opts._type && { queryType: opts._type }),
          state: {
            data: entry.data, dataUpdatedAt: entry.t, dataUpdateCount: 1, error: null, errorUpdateCount: 0,
            errorUpdatedAt: 0, fetchFailureCount: 0, fetchFailureReason: null, fetchMeta: null,
            isInvalidated: false, status: "success", fetchStatus: "idle",
          },
        }],
      }));
    }
  };

  if (!isServer) {
    cacheSub = activeClient.getQueryCache().subscribe(onCacheEvent);
    const registryKey = HYDRATION_KEY_PREFIX + untrack(defaultedOptions).queryHash;
    const primeAndAttach = entry => {
      prime(entry);
      setPrimed(true);
      attach();
    };
    const settle = hydratedMount ? primeAndAttach : prime;
    const entry = takeHydrationValue(registryKey);
    if (entry?.status === "resolved") settle(entry.value);
    else if (entry?.status === "rejected") settle();
    else if (entry?.status === "pending") entry.promise.then(settle, () => settle());
    else if (hydratedMount) primeAndAttach();
    if (!hydratedMount) {
      createRenderEffect(() => isRestoring(), restoring => {
        if (!restoring) attach();
      });
    }
    onCleanup(() => {
      disposed = true;
      observerSub?.();
      observerSub = null;
      cacheSub?.();
      cacheSub = null;
    });
  }

  // The cache entry for the current options without the version read, for
  // setup-time snapshots (see upstream for why they must not read it).
  const lookupQuery = () => {
    const c = client();
    syncClient(c);
    const cache = c.getQueryCache();
    const opts = defaultedOptions();
    const existing = cache.get(opts.queryHash);
    if (existing) return (lastQuery = existing);
    if (lastQuery?.queryHash === opts.queryHash) return lastQuery;
    return (lastQuery = cache.build(c, opts));
  };
  const query = () => {
    version();
    return lookupQuery();
  };

  const isEnabled = () => {
    const opts = defaultedOptions();
    const enabled = typeof opts.enabled === "function" ? opts.enabled(untrack(query)) : opts.enabled;
    return enabled !== false;
  };

  // A function placeholder computes from nothing: Solid holds the previous
  // committed value natively, so previous-data plumbing is unnecessary.
  const resolvePlaceholder = opts => {
    const placeholder = opts.placeholderData;
    if (placeholder === undefined) return undefined;
    return typeof placeholder === "function" ? placeholder() : placeholder;
  };

  // Stable promise identity across recomputes of the same in-flight fetch.
  let chained = null;
  const chainOnce = (base, select, wrap) => {
    if (chained?.base !== base || chained.select !== select) chained = { base, select, value: base.then(wrap) };
    return chained.value;
  };

  const computeData = prev => {
    const opts = defaultedOptions();
    const q = query();
    const state = q.state;
    const select = opts.select;
    const wrap = d => ({ value: select ? select(d) : d });
    if (state.data === undefined && state.status === "pending") {
      const placeholder = resolvePlaceholder(opts);
      if (placeholder !== undefined) return wrap(placeholder);
    }
    if (state.fetchStatus !== "idle") {
      if (state.data === undefined || prev !== undefined) {
        const promise = q.promise;
        if (promise) return chainOnce(promise, select, wrap);
      }
    }
    if (state.status === "error") {
      if (state.data === undefined || shouldThrowError(opts.throwOnError, [state.error, q])) throw state.error;
    }
    if (state.data !== undefined) return wrap(state.data);
    if (isEnabled()) {
      if (isHydrating()) return NEVER;
      if (!primed()) return NEVER;
      if (isRestoring()) return NEVER;
      if (!isServer) observer.setOptions(opts);
      return chainOnce(q.fetch(opts), select, wrap);
    }
    if (isServer) return { value: undefined };
    return NEVER;
  };

  // The data node: a projection on both sides, reconciled by the options'
  // `reconcile` key (default 'id'), with `deferStream` holding the flush.
  const dataStore = createProjection(draft => computeData(draft.value), {}, {
    key: untrack(() => options().reconcile),
    deferStream: untrack(() => options().deferStream),
  });
  const data = () => dataStore.value;

  // Server meta pulls live state and ties an unsettled read to the data node,
  // so only settled state serializes.
  const serverMeta = () => {
    if (query().state.status === "pending" && isEnabled()) data();
    return metaFrom(query().state);
  };
  // Created on both sides for hydration id parity.
  const metaProjection = createProjection(draft => {
    Object.assign(draft, metaFrom(query().state));
  }, untrack(() => metaFrom(lookupQuery().state)));
  const meta = isServer ? new Proxy({}, { get: (_, key) => serverMeta()[key] }) : metaProjection;

  const mountedAt = isServer ? {
    get dataUpdateCount() { return untrack(query).state.dataUpdateCount; },
    get errorUpdateCount() { return untrack(query).state.errorUpdateCount; },
  } : untrack(() => {
    const state = lookupQuery().state;
    return { dataUpdateCount: state.dataUpdateCount, errorUpdateCount: state.errorUpdateCount };
  });

  const direction = () => query().state.fetchMeta?.fetchMore?.direction;
  const placeholderShown = () =>
    meta.status === "pending" && untrack(() => resolvePlaceholder(defaultedOptions())) !== undefined;
  const status = () => (placeholderShown() ? "success" : meta.status);
  // The engine's pending probe is the observable channel for a fetch in
  // flight during a hold; it must be read where the flag is read, so the
  // flags that combine it stay getters here (see README, probes in equations).
  const fetching = () => meta.fetchStatus === "fetching" || isValuePending(() => data());
  // Read `direction()` before `fetching()` (solidjs/solid#4966).
  const fetchingPage = expected => {
    const current = direction();
    return fetching() && current === expected;
  };

  // On the server a memo runs once. An RX field composed from query state
  // that no async read guards (isStale, the page probes) would be computed
  // before the response lands and keep that answer, where upstream's getter
  // is read again when the boundary resolves. Reading the data projection
  // first makes such a memo wait for it; its value or failure is not used.
  const afterData = isServer ? () => {
    try { data(); } catch (error) { if (error instanceof NotReadyError) throw error; }
  } : noop;

  return {
    get data() { return data(); },
    meta,
    mountedAt,
    get placeholderShown() { return placeholderShown(); },
    get fetching() { return fetching(); },
    get loading() { return status() === "pending" && fetching(); },
    get refetching() { return fetching() && status() !== "pending"; },
    get fetchingNextPage() { return fetchingPage("forward"); },
    get fetchingPreviousPage() { return fetchingPage("backward"); },
    // A page fetch is not a refetch (core's InfiniteQueryObserver shape).
    get refetchingAll() {
      const current = direction();
      return fetching() && status() !== "pending" && current !== "forward" && current !== "backward";
    },
    get isEnabled() { return isEnabled(); },
    get isStale() {
      afterData();
      const opts = defaultedOptions();
      const q = untrack(query);
      const staleTime = typeof opts.staleTime === "function" ? opts.staleTime(q) : opts.staleTime;
      // Staleness is read from the cache, not from held state: the version
      // is read through `latest`, so a bump held with a refetch still
      // re-derives it (an RX field is a memo, where upstream's getter
      // recomputed on every read).
      latest(version);
      return q.isStaleByTime(staleTime);
    },
    get promise() { return resolve(() => data()); },
    refetch: refetchOptions => {
      // Target what the UI is asking for now, even during a held transition.
      if (!isServer && latestOptions) observer.setOptions(latestOptions);
      return observer.refetch(refetchOptions);
    },
    // Infinite surface. `direction` is read before fetching state to work
    // around solidjs/solid#4966, as upstream does.
    get direction() { return direction(); },
    get pageOptions() { return defaultedOptions(); },
    get pages() { afterData(); return query().state.data; },
    get dataUpdatedAt() { afterData(); return query().state.dataUpdatedAt; },
    fetchNextPage: fetchOptions => observer.fetchNextPage(fetchOptions),
    fetchPreviousPage: fetchOptions => observer.fetchPreviousPage(fetchOptions),
  };
}
