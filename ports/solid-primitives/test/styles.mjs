import makeModule from "@rx-ports/solid-primitives/styles";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const { createRemSize, useRemSize } = api;
// Value exports are read through their getter: an io function and a setter.
export const getRemSize = api.getRemSize();
export const setServerRemSize = api.setServerRemSize();
