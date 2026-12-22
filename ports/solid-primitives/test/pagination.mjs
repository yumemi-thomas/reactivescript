import pagination from "@rx-ports/solid-primitives/pagination";
import { createApp } from "@reactivescript/runtime";
const api = pagination(createApp({ root: null }));
export const createSegment = api.createSegment;
export const createPagination = (...args) => api.createPagination(...args)();
export const createInfiniteScroll = (...args) => api.createInfiniteScroll(...args)();
export const PAGINATION_DEFAULTS = api.PAGINATION_DEFAULTS();
