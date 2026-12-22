// dehydrateSettled (upstream dehydrateSettled.ts, TanStack/query@8bd6698,
// MIT): wait until no query is fetching, including fetches that start while
// waiting, then dehydrate.
import { dehydrate } from "@tanstack/query-core";

export async function dehydrateSettled(client, options) {
  const cache = client.getQueryCache();
  for (;;) {
    const pending = cache.getAll().filter(query => query.state.fetchStatus !== "idle").map(query => query.promise);
    if (pending.length === 0) break;
    await Promise.allSettled(pending);
  }
  return dehydrate(client, options);
}
