import makeModule from "@rx-ports/solid-primitives/audio";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const createAudio = (...args) => api.createAudio(...args)();
export const makeAudio = (...args) => api.makeAudio(...args)();
export const makeAudioPlayer = (...args) => api.makeAudioPlayer(...args)();
