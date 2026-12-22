import makeModule from "@rx-ports/solid-primitives/spring";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const { createDerivedSpring } = api;
export const makeSpring = (...args) => api.makeSpring(...args)();
export const createSpring = (...args) => api.createSpring(...args)();
