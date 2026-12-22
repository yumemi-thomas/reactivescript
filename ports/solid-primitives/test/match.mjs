import makeModule from "@rx-ports/solid-primitives/match";
import { createApp } from "@reactivescript/runtime";
const api = makeModule(createApp({ root: null }));
export const MatchField = api.MatchField();
export const MatchTag = api.MatchTag();
export const MatchValue = api.MatchValue();
