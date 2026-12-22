import makeModule from "@rx-ports/solid-primitives/utils/immutable";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const { shallowArrayCopy, shallowObjectCopy, shallowCopy, withArrayCopy, withObjectCopy, withCopy, clamp, drop, dropRight, filterOut, filter, sort, map, slice, fill, flatten } = api;
export const { add, substract, multiply, divide, power, get, omit, pick, merge, push, splice, concat, removeItems, filterInstance, filterOutInstance, split, remove, sortBy } = api;
export const update = api.update;
