import makeModule from "@rx-ports/solid-primitives/pointer";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const { getPositionToElement, createPointerPosition, createPointerList } = api;
export const pointerPosition = (...args) => api.pointerPosition(...args)();
export const pointerHover = (...args) => api.pointerHover(...args)();
export const createPointerListeners = (...args) => void api.createPointerListeners(...args);
export const createPerPointerListeners = (...args) => void api.createPerPointerListeners(...args);
