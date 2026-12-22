import makeModule from "@rx-ports/solid-primitives/notification";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const createNotification = (...args) => api.createNotification(...args)();
export const createNotificationPermission = (...args) => api.createNotificationPermission(...args)();
export const isNotificationSupported = api.isNotificationSupported();
export const makeNotification = (...args) => api.makeNotification(...args)();
