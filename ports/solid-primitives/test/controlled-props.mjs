import controlled from "@rx-ports/solid-primitives/controlled-props";
import { createApp } from "@reactivescript/runtime";
const api = controlled(createApp({ root: null }));
export const { BoolProp, NumberProp, RangeProp, StringProp, SelectProp } = api;
export const createControlledProp = (...args) => api.createControlledProp(...args)();
export const createControlledProps = (...args) => api.createControlledProps(...args)();
