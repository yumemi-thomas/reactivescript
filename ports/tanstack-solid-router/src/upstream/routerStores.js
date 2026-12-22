// packages/solid-router/src/routerStores.ts of TanStack Router at 6625031e4a7bd0995710805feda7765b7bf0a403 (@tanstack/solid-router 2.0.0-rc.12): types removed
// and JSX compiled by build.mjs. Do not edit.
import * as Solid from "solid-js";
import {
  createNonReactiveMutableStore,
  createNonReactiveReadonlyStore
} from "@tanstack/router-core";
import { isServer } from "@tanstack/router-core/isServer";
const getStoreFactory = (opts) => {
  if (isServer ?? opts.isServer) {
    return {
      createMutableStore: createNonReactiveMutableStore,
      createReadonlyStore: createNonReactiveReadonlyStore,
      batch: (fn) => fn()
    };
  }
  let writeEpoch = 0;
  function createSolidMutableStore(initialValue) {
    const [signal, setSignal] = Solid.createSignal(initialValue);
    let current = initialValue;
    let dirty = false;
    return {
      get: () => {
        const settled = signal();
        if (dirty && settled === current) dirty = false;
        return dirty ? current : settled;
      },
      set: (next) => {
        current = typeof next === "function" ? next(current) : next;
        dirty = true;
        writeEpoch++;
        setSignal(() => current);
      }
    };
  }
  function createSolidReadonlyStore(read) {
    const memo = Solid.createRoot(() => Solid.createMemo(read));
    let cache;
    let cachedAt = -1;
    return {
      get: () => {
        memo();
        if (cachedAt !== writeEpoch) {
          cache = Solid.untrack(read);
          cachedAt = writeEpoch;
        }
        return cache;
      }
    };
  }
  return {
    createMutableStore: createSolidMutableStore,
    createReadonlyStore: createSolidReadonlyStore,
    batch: (fn) => fn()
  };
};
export {
  getStoreFactory
};
