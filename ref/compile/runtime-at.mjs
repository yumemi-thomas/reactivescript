// 11 CP-4b: a compiled module imports its helpers from `@reactivescript/runtime` by name; a runner that writes one to
// disk outside an install names its own copy of the runtime for the target it lowered to (universal: the string
// renderer's, rt.ts; dom and spa: the browser's, rt-web.ts; ssr: the server's, rt-server.ts).
import { fileURLToPath } from "node:url";
const files = { universal: "./rt.ts", dom: "./rt-web.ts", spa: "./rt-web.ts", ssr: "./rt-server.ts" };
/** `code` with its runtime import naming the file of `target`'s runtime. */
export const runtimeAt = (code, target) => code.replaceAll('"@reactivescript/runtime"', JSON.stringify(fileURLToPath(new URL(files[target], import.meta.url))));
