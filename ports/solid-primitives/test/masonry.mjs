import makeModule from "@rx-ports/solid-primitives/masonry";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const createMasonry = api.createMasonry();
