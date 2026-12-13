// Views are JSX; Solid's own compiler (@solidjs/compiler, from the next branch) lowers them for each target, so the
// DOM, the server and the test renderer run exactly the code shape Solid's compiler emits — hydration keys, marker
// regions, scoped holes, fragment memos (spec 10, Implementation). The reactive declarations around them are __rt calls.
import { transform } from "@solidjs/compiler";
import { fileURLToPath } from "node:url";
export type Target = "universal" | "dom" | "ssr";
/** 08 CN-3d, 11 CP-4b (2026-12-02): a client-only build ("spa": Solid's plugin with `hydratable: false`) lowers its views as
 *  Solid does for one — no hydration markers, `template` cloned and not claimed — and its `main` hands the app no way to
 *  hydrate, so `mount` reaches `render` alone and @solidjs/web's hydration (and solid-js's, behind it) is left out of
 *  the bundle. A build that hydrates (dom) hands it on: the entry's `main` registers Solid's `hydrate` with the runtime
 *  (`hydrates`), which `mount(view, true)` calls. Appended after Solid's output, so no line of it moves. */
export type Lowering = Target | "spa";
export const HYDRATES = (moduleName: string) => `\nimport { hydrate as _$hydrate } from ${JSON.stringify(moduleName)};\nimport { hydrates as rt$hydrates } from "@reactivescript/runtime";\nrt$hydrates(_$hydrate);\n`;
export const MAIN = /(?:^|\n)export default function main\(/;
export const STRING_RENDERER = fileURLToPath(new URL("./string-renderer.ts", import.meta.url));
/** An element's name may have a `.` (MO-11q: `<my-kit.card>`, `<svg.g>`), which JSX reads as a member of a component: it is written
 *  with a mark, and the mark taken off what Solid's compiler answers. */
const DOT = "__rx_dot_";
export const jsxTag = (tag: string) => tag.replaceAll(".", DOT);
/** Each module's JSX → JavaScript for `target` (dom and ssr with hydration; spa, dom without; universal over the test
 *  renderer). */
export function lowerViews(files: Map<string, string>, target: Lowering): Map<string, string> {
  const out = new Map<string, string>();
  for (const [name, code] of files) {
    const generate = target === "spa" ? "dom" : target, moduleName = target === "universal" ? STRING_RENDERER : "@solidjs/web";
    const r = transform(code, { filename: name.replace(/\.mjs$/, ".jsx"), generate, hydratable: target === "dom" || target === "ssr", moduleName });
    const lowered = r.code.replaceAll(DOT, ".");
    out.set(name, target === "dom" && MAIN.test(lowered) ? lowered + HYDRATES(moduleName) : lowered);
  }
  return out;
}
