import { checkSplit } from "../../check-split.mjs";

checkSplit(import.meta.url, pkg => ({
  values: ["useRouter", "createRouter", "Link"],
  type: "RouterHistory",
  subpaths: { "ssr/client": "RouterClient", "ssr/server": "RouterServer" },
  dependent: `export { useRouter, Link } from "${pkg.name}"
export fn keyOf(k: string): string => k + "!"`,
  rxModule: `import { RouterHistory } from "${pkg.name}"
import { keyOf } from "dep"
export fn same(h: RouterHistory): RouterHistory => h
export fn label(k: string): string => keyOf(k)`,
  runFactory: `import { createRouter as hostRouter } from "${pkg.name}/api";
eq("named JS host export", typeof hostRouter, "function");
eq("router hook", typeof api.useRouter, "function");
eq("component", typeof api.Link, "function");
eq("dep factory", d.keyOf("k"), "k!");
eq("dep re-export", typeof d.useRouter, "function");`,
}));
