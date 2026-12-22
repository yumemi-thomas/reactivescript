import keyed from "@rx-ports/solid-primitives/keyed";
import { createApp } from "@reactivescript/runtime";
export const { keyArray, Key, Entries, MapEntries, SetValues, Rerun } = keyed(createApp({ root: null }));
