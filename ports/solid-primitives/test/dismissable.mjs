import makeModule from "@rx-ports/solid-primitives/dismissable";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const createDismissableLayer = (...args) => api.createDismissableLayer(...args)();
export const getLayerStack = api.getLayerStack();
export const getTopLayer = api.getTopLayer();
export const isTopLayer = api.isTopLayer();
export const makeDismissableLayer = (...args) => api.makeDismissableLayer(...args)();
export const useLayerStack = (...args) => api.useLayerStack(...args)();
