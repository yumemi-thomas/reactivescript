import makeModule from "@rx-ports/solid-primitives/flux-store";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const createAction = api.createAction();
export const createActions = api.createActions();
export const createFluxStore = api.createFluxStore();
export const createFluxStoreFactory = api.createFluxStoreFactory();
