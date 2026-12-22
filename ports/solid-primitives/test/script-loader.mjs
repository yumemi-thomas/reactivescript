import makeModule from "@rx-ports/solid-primitives/script-loader";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const createScriptLoader = (...args) => api.createScriptLoader(...args)();
