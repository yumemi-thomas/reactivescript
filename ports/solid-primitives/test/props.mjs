import makeModule from "@rx-ports/solid-primitives/props";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const { combineHandlers, combineProps, combineStyle, filterProps, partitionProps, stringStyleToObject } = api;
export const propTraps = api.propTraps();
export const createPropsPredicate = (...args) => api.createPropsPredicate(...args)();
