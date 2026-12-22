import makeModule from "@rx-ports/solid-primitives/controlled-signal";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const createControllableSignal = (...args) => api.createControllableSignal(...args)();
export const createControllableBooleanSignal = (...args) => api.createControllableBooleanSignal(...args)();
export const createControllableArraySignal = (...args) => api.createControllableArraySignal(...args)();
export const createControllableSetSignal = (...args) => api.createControllableSetSignal(...args)();
export const createToggleState = (...args) => api.createToggleState(...args)();
