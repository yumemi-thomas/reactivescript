import presence from "@rx-ports/solid-primitives/presence";
import { createApp } from "@reactivescript/runtime";
export const createPresence = (...args) => presence(createApp({ root: null })).createPresence(...args)();
