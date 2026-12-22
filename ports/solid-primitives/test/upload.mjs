import makeModule from "@rx-ports/solid-primitives/upload";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const createDropzone = (...args) => api.createDropzone(...args)();
export const createFilePicker = (...args) => api.createFilePicker(...args)();
export const createFileUploader = (...args) => api.createFileUploader(...args)();
export const dropzone = options => api.dropzone(options)();
export const fileSender = api.fileSender;
export const fileUploader = options => api.fileUploader(options)();
