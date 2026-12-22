import makeModule from "@rx-ports/solid-primitives/vibrate";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const { frequencyToPattern } = api;
// A value export is read through its getter: an io function.
export const isVibrationSupported = api.isVibrationSupported();
export const makeVibrate = (...args) => api.makeVibrate(...args)();
export const makePulse = (...args) => api.makePulse(...args)();
export const createVibrate = (...args) => api.createVibrate(...args)();
export const createPulse = (...args) => api.createPulse(...args)();
