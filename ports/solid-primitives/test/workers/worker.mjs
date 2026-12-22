import makeModule from "@rx-ports/solid-primitives/workers/worker";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const workerScope = api.workerScope();
