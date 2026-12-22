import makeModule from "@rx-ports/solid-primitives/mutable";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const createMutable = (...args) => api.createMutable(...args)();
export const modifyMutable = api.modifyMutable();
