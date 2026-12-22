import makeModule from "@rx-ports/solid-primitives/lifecycle";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const { createIsMounted, isHydrated, onElementConnect } = api;
export const createConnectRef = (...args) => api.createConnectRef(...args)();
