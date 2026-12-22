import makeModule from "@rx-ports/solid-primitives/list";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const List = api.List();
export const listArray = api.listArray();
