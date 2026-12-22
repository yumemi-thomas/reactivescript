import makeModule from "@rx-ports/solid-primitives/jsx-tokenizer";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const createObjectToken = api.createObjectToken();
export const createToken = api.createToken();
export const createTokenizer = api.createTokenizer();
export const isToken = api.isToken();
export const resolveTokens = api.resolveTokens();
