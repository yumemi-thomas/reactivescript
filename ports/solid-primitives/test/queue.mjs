import makeModule from "@rx-ports/solid-primitives/queue";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const createConcurrentTaskQueue = (...args) => api.createConcurrentTaskQueue(...args)();
export const createPriorityQueue = (...args) => api.createPriorityQueue(...args)();
export const createQueue = (...args) => api.createQueue(...args)();
export const createTaskQueue = (...args) => api.createTaskQueue(...args)();
export const makePriorityQueue = api.makePriorityQueue();
export const makeQueue = (...args) => api.makeQueue(...args)();
