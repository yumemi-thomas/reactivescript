import makeModule from "@rx-ports/solid-primitives/event-dispatcher";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const createEventDispatcher = props => api.createEventDispatcher(props)();
