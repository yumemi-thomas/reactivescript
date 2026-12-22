import { $PROXY, $TRACK, DEV, runWithOwner, untrack, snapshot } from "solid-js";
import { isServer } from "@solidjs/web";

export function connect({ createLazyMemo, recordValue }) {
  // track-deep
  function trackDeep(store) {
    traverse(store, new Set());
    return store;
  }
  function traverse(value, seen) {
    let isArray;
    let proto;
    if (
      recordValue(value) &&
      !seen.has(value) &&
      ((isArray = Array.isArray(value)) ||
        value[$PROXY] ||
        !(proto = Object.getPrototypeOf(value)) ||
        proto === Object.prototype)
    ) {
      seen.add(value);
      for (const child of isArray ? value : Object.values(value)) traverse(child, seen);
    }
  }
  const deepTrack = trackDeep;

  // track-store
  function trackStore(store) {
    traverseStore(store, new Set());
    return store;
  }
  function traverseStore(node, seen) {
    if (!($TRACK in node) || seen.has(node)) return;
    seen.add(node);
    node[$TRACK];
    for (const child of Object.values(node)) {
      if (recordValue(child)) {
        traverseStore(child, seen);
      }
    }
  }

  // store-updates
  function* entries(obj) {
    if (Array.isArray(obj)) {
      for (let i = 0; i < obj.length; i++) {
        yield [i, obj[i]];
      }
    } else {
      yield* Object.entries(obj)[Symbol.iterator]();
    }
  }
  const StoreNodeChildrenCache = new WeakMap();
  function getStoreNodechildren(node) {
    let signal = StoreNodeChildrenCache.get(node);
    if (!signal) {
      const isArray = Array.isArray(node);
      signal = runWithOwner(null, () =>
        createLazyMemo(() => {
          node[$TRACK];
          const unwrapped = untrack(() => snapshot(node));
          const children = isArray ? [] : {};
          for (const [key, child] of entries(unwrapped)) {
            const live = node[key];
            let childNode;
            if (
              recordValue(child) && // Prefer the proxy stored on the plain value ($PROXY), falling back to the live
              // store proxy read above (which re-wraps nested objects on access).
              ((childNode = child[$PROXY]) || ((childNode = live) && $TRACK in childNode))
            ) {
              children[key] = childNode;
            }
          }
          return children;
        }),
      );
      StoreNodeChildrenCache.set(node, signal);
    }
    return signal();
  }
  let CurrentUpdates;
  let SeenNodes;
  function newCacheNode(children) {
    const record = { ...children };
    for (const [key, node] of entries(children)) {
      if (SeenNodes.has(node)) continue;
      SeenNodes.add(node);
      record[key] = newCacheNode(getStoreNodechildren(node));
    }
    return { children, record };
  }
  function compareStoreWithCache(node, parent, key, path) {
    if (SeenNodes.has(node)) return;
    SeenNodes.add(node);
    const cacheNode = parent[key],
      children = getStoreNodechildren(node);
    if (cacheNode && children === cacheNode.children) {
      for (const [key2, child] of entries(children)) {
        compareStoreWithCache(child, cacheNode.record, key2, [...path, key2]);
      }
    } else {
      parent[key] = newCacheNode(children);
      CurrentUpdates.push({ path, value: node });
    }
  }
  function captureStoreUpdates(store) {
    if (isServer) {
      let init = true;
      return () => (init ? ((init = false), [{ path: [], value: store }]) : []);
    }
    if (!(typeof store === "object" && store !== null && $TRACK in store)) {
      if (DEV) {
        console.warn("captureStoreUpdates expects a store, got", store);
      }
      let init = true;
      return () => (init ? ((init = false), [{ path: [], value: store }]) : []);
    }
    const cache = {};
    return () => {
      CurrentUpdates = [];
      SeenNodes = new WeakSet();
      compareStoreWithCache(store, cache, "root", []);
      return CurrentUpdates;
    };
  }
  return {
    captureStoreUpdates,
    deepTrack,
    trackDeep,
    trackStore,
  };
}
