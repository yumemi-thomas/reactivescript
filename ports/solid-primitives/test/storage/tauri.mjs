import tauri from "@rx-ports/solid-primitives/storage/tauri";
import { createApp } from "@reactivescript/runtime";
export const tauriStorage = (...args) => tauri(createApp({ root: null })).tauriStorage(...args)();
