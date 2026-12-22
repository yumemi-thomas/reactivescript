import makeModule from "@rx-ports/solid-primitives/mouse";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const { getPositionToElement, getPositionToScreen, getPositionInElement } = api;
export const makeMousePositionListener = (...args) => api.makeMousePositionListener(...args)();
export const makeMouseInsideListener = (...args) => api.makeMouseInsideListener(...args)();
export const createMousePosition = (...args) => api.createMousePosition(...args)();
export const useMousePosition = (...args) => api.useMousePosition(...args)();
export const createPositionToElement = (...args) => api.createPositionToElement(...args)();
