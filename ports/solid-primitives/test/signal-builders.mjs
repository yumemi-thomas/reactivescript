import makeModule from "@rx-ports/solid-primitives/signal-builders";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const { toggle, string, float, int, join, lowercase, uppercase, capitalize, substring, round, ceil, floor, clamp, drop, dropRight, filter, filterOut, sort, map, slice, remove, flatten } = api;
export const { template, add, substract, multiply, divide, power, push, splice, removeItems, concat, filterInstance, filterOutInstance, omit, pick, get, merge } = api;
export const update = api.update;
