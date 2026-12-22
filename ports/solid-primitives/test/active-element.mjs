import makeModule from "@rx-ports/solid-primitives/active-element";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const makeActiveElementListener = (...args) => api.makeActiveElementListener(...args)();
export const createActiveElement = api.createActiveElement;
export const focus = (...args) => api.focus(...args)();
