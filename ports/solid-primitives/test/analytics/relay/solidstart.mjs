import makeModule from "@rx-ports/solid-primitives/analytics/relay/solidstart";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const createSolidStartRelayPlugin = api.createSolidStartRelayPlugin;
