import sortable from "@rx-ports/solid-primitives/sortable";
import { createApp } from "@reactivescript/runtime";
const api = sortable(createApp({ root: null }));
export const { ascending, descending, by, reverse, sortedIndex, sortedIndexBy, insertSorted, makeSorted, createSorted } = api;
export const combine = api.combine;
export const createSortedIndex = (...args) => api.createSortedIndex(...args)();
export const createSortedProjection = (...args) => api.createSortedProjection(...args)();
