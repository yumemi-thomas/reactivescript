import makeModule from "@rx-ports/solid-primitives/event-props";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const createEventProps = (...args) => api.createEventProps(...args)();
