import makeModule from "@rx-ports/solid-primitives/tween";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const createTween = api.createTween;
