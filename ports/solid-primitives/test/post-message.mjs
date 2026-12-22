import makeModule from "@rx-ports/solid-primitives/post-message";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const createPostMessage = api.createPostMessage();
export const makePostMessage = api.makePostMessage();
