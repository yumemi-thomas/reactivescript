import makeModule from "@rx-ports/solid-primitives/virtual";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const VirtualList = api.VirtualList();
export const createVirtualList = (...args) => api.createVirtualList(...args)();
