import makeModule from "@rx-ports/solid-primitives/devices";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const { createDevices, createMicrophones, createSpeakers, createCameras } = api;
