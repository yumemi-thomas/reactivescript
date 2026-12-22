// Solid contexts, the provider's lifecycle and its hydration/single-flight
// channels. Adapted from packages/solid-query/src/QueryClientProvider.tsx and
// isRestoring.ts at TanStack/query@8bd6698 (MIT, see NOTICE).
//
// The two contexts stay Solid contexts: they are public API that JS renders
// directly (`<IsRestoringContext value={…}>`), and the persister package
// provides IsRestoringContext from outside. The provider component itself
// is RX (provider.rx).
import { createComponent, createContext, createMemo, isHydratable, onCleanup, useContext } from "solid-js";
import { REVALIDATE_HEADER, getHydrationWriter } from "@solidjs/web";
import { subscribeFlightData } from "@solidjs/web/server-functions";
import { hydrate } from "@tanstack/query-core";

const isServer = typeof window === "undefined";

/** Namespace prefix for cache entries in Solid's hydration registry. */
export const HYDRATION_KEY_PREFIX = "sq:";
/** The query cache's single-flight source id. */
export const FLIGHT_DATA_SOURCE = "sq";
const REVALIDATE_ALL = "*";

export const QueryClientContext = createContext(null);
export const IsRestoringContext = createContext(() => false);

export const useIsRestoring = () => useContext(IsRestoringContext);

export const useQueryClient = queryClient => {
  if (queryClient) return queryClient;
  const client = useContext(QueryClientContext);
  if (!client) throw new Error("No QueryClient set, use QueryClientProvider to set one");
  return client();
};

/** A hook's client, made where the hook is bound: an explicit one wins over the context, which it reads only without one
 *  (context.d.rx: `uses(client unless queryClient)`). The hooks pass it on to their hosts (queryLayer, queryRows,
 *  the mutation and aggregate hosts), which then never read the context themselves. */
export function clientOf(queryClient) {
  return createMemo(() => useQueryClient(queryClient?.()));
}

/** The client as an accessor: an explicit client wins over the context. */
export const resolveClient = queryClient => () => useQueryClient(queryClient?.());

/** Renders children under QueryClientContext. */
export function ClientScope(props) {
  return createComponent(QueryClientContext, {
    value: () => props.client,
    get children() { return props.children; },
  });
}

// Key-scoped invalidation of what a mutation's X-Revalidate header declares
// beyond the payload the server folded for this cache.
function sweepRevalidatedQueries(client, payload, response) {
  const declared = response.headers.get(REVALIDATE_HEADER);
  if (declared === null) return;
  const covered = new Set(payload?.queries.map(query => query.queryHash) ?? []);
  const uncovered = query => !covered.has(query.queryHash);
  const keys = declared.split(",");
  if (keys.includes(REVALIDATE_ALL)) {
    client.invalidateQueries({ predicate: uncovered }).catch(() => undefined);
    return;
  }
  for (const key of keys) {
    if (!key) continue;
    client.invalidateQueries({ queryKey: [key], predicate: uncovered }).catch(() => undefined);
  }
}

// Serialize every query the request touches into Solid's hydration registry,
// content-addressed by hash, at fetch-dispatch time.
function serializeCacheOnServer(client) {
  const writer = getHydrationWriter();
  if (!writer || !writer.async || !isHydratable()) return;
  const cache = client.getQueryCache();
  const shouldDehydrateQuery = client.getDefaultOptions().dehydrate?.shouldDehydrateQuery;
  const seen = new Set();
  const serializeQuery = query => {
    if (seen.has(query.queryHash)) return;
    if (shouldDehydrateQuery && !shouldDehydrateQuery(query)) return;
    const state = query.state;
    if (state.status === "success") {
      seen.add(query.queryHash);
      writer.write(HYDRATION_KEY_PREFIX + query.queryHash, { data: state.data, t: state.dataUpdatedAt });
    } else if (state.fetchStatus !== "idle") {
      const promise = query.promise;
      if (!promise) return;
      seen.add(query.queryHash);
      writer.write(HYDRATION_KEY_PREFIX + query.queryHash,
        promise.then(() => ({ data: query.state.data, t: query.state.dataUpdatedAt })));
    }
  };
  for (const query of cache.getAll()) serializeQuery(query);
  onCleanup(cache.subscribe(event => serializeQuery(event.query)));
}

/**
 * The provider's lifecycle under the current owner: mount the client, and on
 * the server serialize its cache and tear it down with the render; on the
 * client subscribe the cache's single-flight consumer.
 */
export function mountClient(client) {
  client.mount();
  onCleanup(() => client.unmount());
  if (isServer) {
    serializeCacheOnServer(client);
    onCleanup(() => {
      client.cancelQueries().catch(() => undefined);
      client.clear();
    });
  } else {
    onCleanup(subscribeFlightData(FLIGHT_DATA_SOURCE, (data, context) => {
      if (data) hydrate(client, data);
      sweepRevalidatedQueries(client, data, context.response);
    }));
  }
}
