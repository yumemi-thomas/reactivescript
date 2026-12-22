import makeModule from "@rx-ports/solid-primitives/analytics/relay";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const createServerPlugin = api.createServerPlugin;
