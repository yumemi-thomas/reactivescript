import makeModule from "@rx-ports/solid-primitives/cursor";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const makeBodyCursor = (...args) => api.makeBodyCursor(...args)();
export const makeElementCursor = (...args) => api.makeElementCursor(...args)();
export const cursorRef = (...args) => api.cursorRef(...args)();
export const createBodyCursor = (...args) => void api.createBodyCursor(...args);
export const createElementCursor = (...args) => void api.createElementCursor(...args);
export const createDragCursor = (...args) => void api.createDragCursor(...args);
