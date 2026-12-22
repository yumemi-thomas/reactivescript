import makeModule from "@rx-ports/solid-primitives/state-machine";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const createMachine = (...args) => api.createMachine(...args)();
