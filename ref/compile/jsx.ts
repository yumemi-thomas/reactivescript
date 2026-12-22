// Views are JSX; Solid's own compiler (@solidjs/compiler, from the next branch) lowers them for each target, so the
// DOM, the server and the test renderer run exactly the code shape Solid's compiler emits — hydration keys, marker
// regions, scoped holes, fragment memos (spec 10, Implementation). The reactive declarations around them are __rt calls.
import { transform } from "@solidjs/compiler";
import { fileURLToPath } from "node:url";
export type Target = "universal" | "dom" | "ssr";
export const STRING_RENDERER = fileURLToPath(new URL("./string-renderer.ts", import.meta.url));
/** Each module's JSX → JavaScript for `target` (dom and ssr with hydration; universal over the test renderer). */
export function lowerViews(files: Map<string, string>, target: Target): Map<string, string> {
  const out = new Map<string, string>();
  for (const [name, code] of files) {
    const r = transform(code, { filename: name.replace(/\.mjs$/, ".jsx"), generate: target, hydratable: target !== "universal", moduleName: target === "universal" ? STRING_RENDERER : "@solidjs/web" });
    out.set(name, target === "dom" ? checkedHoles(r.code, "@solidjs/web") : r.code);
  }
  return out;
}
/** 10 SV-7c (2026-12-13): DOM output takes its `insert` from the runtime as the module starts (`__rt.hole(insert)`), so a
 *  development build compares each text hole with the server's text while the page hydrates (compile/rt-web.ts `hole`).
 *  Every view runs inside the module's `main(__rt)` or `module(__rt)`; until it is called the binding is Solid's own.
 *  The same rewrite as emit.rs `checked_holes`. */
export function checkedHoles(code: string, moduleName: string): string {
  const imp = `import { insert as _$insert } from ${JSON.stringify(moduleName)};`;
  if (!code.includes(imp)) return code;
  return code
    .replace(imp, () => `import { insert as _$insert$ } from ${JSON.stringify(moduleName)}; let _$insert = _$insert$;`)
    .replace(/^(export default function (?:main|module)\(__rt\) \{)$/m, (_, head: string) => `${head} _$insert = __rt.hole?.(_$insert$) ?? _$insert$;`);
}
