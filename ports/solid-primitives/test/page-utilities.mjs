import makeModule from "@rx-ports/solid-primitives/page-utilities";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const createPageVisibility = api.createPageVisibility;
export const usePageVisibility = api.usePageVisibility;
export const makePageLeave = (...args) => api.makePageLeave(...args)();
export const createPageLeaveBlocker = (...args) => api.createPageLeaveBlocker(...args)();
