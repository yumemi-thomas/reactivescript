import history from "@rx-ports/solid-primitives/history";
import { createApp } from "@reactivescript/runtime";
export const createUndoHistory = (...args) => history(createApp({ root: null })).createUndoHistory(...args)();
