import makeModule from "@rx-ports/solid-primitives/destructure";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const destructure = (...args) => api.destructure(...args)();
