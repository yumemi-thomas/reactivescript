import makeModule from "@rx-ports/solid-primitives/list-state";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const createListState = (...args) => api.createListState(...args)();
export const createMultiSelectListState = (...args) => api.createMultiSelectListState(...args)();
