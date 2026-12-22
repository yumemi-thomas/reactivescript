// useQueries rows (upstream useQueries.ts, TanStack/query@8bd6698, MIT).
// One query instance per index of `queries`, created and disposed with the
// length by Solid's `repeat`, and the combined result behind a stable proxy
// facade. JS because each row is a query result whose fields hold, and an RX
// list of such results hides those reads: the checker follows held fields by
// name, not by element (RESULT_AS_VALUE). RX row lists (`x = for y in xs`,
// RG-2d) cover rows whose values it can follow (G8).
import { $TRACK, createMemo, repeat } from "solid-js";

/**
 * @param queriesOptions accessor of `{ queries, combine? }`
 * @param queryClient accessor of an explicit client, or of undefined
 * @param useQuery the compiled RX `useQuery`, called once per row under the row's owner
 */
export function queryRows(queriesOptions, queryClient, useQuery) {
  const length = createMemo(() => queriesOptions().queries.length);
  const results = repeat(length, index => {
    // When the array shrinks, cache events can reach this row before its
    // disposal runs; it keeps answering with its last options.
    let lastOptions;
    return useQuery(() => {
      const next = queriesOptions().queries[index];
      if (next !== undefined) lastOptions = next;
      return lastOptions;
    }, queryClient)();
  });
  const combined = createMemo(() => {
    const combine = queriesOptions().combine;
    const list = results();
    return combine ? combine(list) : list;
  });
  // Property reads pull through the memo; $TRACK hands list helpers the
  // underlying array for diffing.
  return new Proxy([], {
    get(_, prop) {
      if (prop === $TRACK) return combined();
      return Reflect.get(combined(), prop);
    },
    has(_, prop) {
      if (prop === $TRACK) return true;
      return Reflect.has(combined(), prop);
    },
    ownKeys() {
      return Reflect.ownKeys(combined());
    },
    getOwnPropertyDescriptor(_, prop) {
      const descriptor = Reflect.getOwnPropertyDescriptor(combined(), prop);
      if (descriptor) descriptor.configurable = true;
      return descriptor;
    },
  });
}
