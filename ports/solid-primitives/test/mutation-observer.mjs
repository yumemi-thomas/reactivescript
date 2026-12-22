import makeModule from "@rx-ports/solid-primitives/mutation-observer";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const createMutationObserver = api.createMutationObserver();
export const mutationObserver = api.mutationObserver();
