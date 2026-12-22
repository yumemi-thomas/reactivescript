import makeModule from "@rx-ports/solid-primitives/analytics/relay/tanstack";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const createTanStackRelayPlugin = api.createTanStackRelayPlugin;
