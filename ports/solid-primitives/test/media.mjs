import media from "@rx-ports/solid-primitives/media";
import { createApp } from "@reactivescript/runtime";
const api = media(createApp({ root: null }));
export const makeMediaQueryListener = (...args) => api.makeMediaQueryListener(...args)();
export const createMediaQuery = api.createMediaQuery;
export const createPrefersDark = api.createPrefersDark;
export const usePrefersDark = api.usePrefersDark;
export const createBreakpoints = (...args) => api.createBreakpoints(...args)();
export const sortBreakpoints = api.sortBreakpoints;
