import makeModule from "@rx-ports/solid-primitives/scroll";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const { getScrollParent, isScrollable, getScrollPosition } = api;
export const makeScrollPositionListener = (...args) => api.makeScrollPositionListener(...args)();
export const createScrollPosition = (...args) => api.createScrollPosition(...args)();
export const useWindowScrollPosition = (...args) => api.useWindowScrollPosition(...args)();
export const useWindowScrollPositionRaf = (...args) => api.useWindowScrollPositionRaf(...args)();
export const createPreventScroll = (...args) => void api.createPreventScroll(...args);
