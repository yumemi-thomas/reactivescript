import makeModule from "@rx-ports/solid-primitives/cookies";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const createServerCookie = api.createServerCookie();
export const createUserTheme = api.createUserTheme();
export const getCookiesString = api.getCookiesString();
export const parseCookie = api.parseCookie;
