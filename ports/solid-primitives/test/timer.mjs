// JS consumers call the package factory with an app, then read the binding.
// The timer and each control method come from the compiled library.
import timer from "@rx-ports/solid-primitives/timer";
import { createApp } from "@reactivescript/runtime";
const calls = name => (...args) => timer(createApp({ root: null }))[name](...args)();
export const makeTimer = calls("makeTimer");
export const createTimer = (...args) => { timer(createApp({ root: null })).createTimer(...args); };
export const createTimeoutLoop = (...args) => { timer(createApp({ root: null })).createTimeoutLoop(...args); };
export const makePausableTimer = calls("makePausableTimer");
export const createPausableTimer = calls("createPausableTimer");
export const createPolled = (...args) => timer(createApp({ root: null })).createPolled(...args);
export const createIntervalCounter = (...args) => timer(createApp({ root: null })).createIntervalCounter(...args);
