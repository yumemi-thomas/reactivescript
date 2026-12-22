import makeModule from "@rx-ports/solid-primitives/connectivity";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const { createConnectivitySignal, useConnectivitySignal } = api;
export const makeConnectivityListener = (...args) => api.makeConnectivityListener(...args)();
export const makeNetworkInformation = (...args) => api.makeNetworkInformation(...args)();
export const createNetworkInformation = (...args) => api.createNetworkInformation(...args)();
export const useNetworkInformation = (...args) => api.useNetworkInformation(...args)();
