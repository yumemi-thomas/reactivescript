import makeModule from "@rx-ports/solid-primitives/transition-group";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const createListTransition = (...args) => api.createListTransition(...args)();
export const createSwitchTransition = (...args) => api.createSwitchTransition(...args)();
