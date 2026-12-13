// 11 CP-4b (2026-12-02, the runtime study's step 1): how a compiled module reaches the runtime. The code generator writes
// every helper as `__rt.name(…)` and the app as `__rt`; this pass, over the module's syntax tree, prints what is run:
//   - a helper is the module's import of it by name, `rt$name` (`import { source as rt$source } from
//     "@reactivescript/runtime"`; a component written as a tag, `Rt$Portal`): a bundler keeps what some module names,
//     and the runtime is no longer one table every module is handed
//   - the app is `__app`, handed to `main` and to a dependency's factory; `rt$prelude(__app)` is its prelude, asked only
//     by a module that reads it
//   - a helper that reads the app's own state (`APP_TAKING`) is given it first: `rt$action(__app, gen)`
// Handler rows of the scenario harness (`dynamic`) are run by `new Function("__rt", "__app", "__B", …)` with the
// runtime module's namespace as `__rt`: they keep `__rt.name`, with the app given the same way.
// The crate prints the same through `rt()` and `rtc()` (compiler/src/js.rs); ref/crate.ts holds the two texts alike.
import { parseSync } from "rolldown/utils";

/** The helpers that take the app first: what each reads of it is said where it is defined (rt-web.ts, rt-server.ts). */
export const APP_TAKING = new Set(["action", "api", "awaited", "dget", "dset", "effect", "errorClass", "hoisted", "inferred", "jsClass", "jsError", "key", "lookup", "module", "now", "prelude", "refresh", "reg", "serverCall", "serverRef", "serverWrap", "word"]);
/** The runtime's components a view names as a tag: an import whose name begins with a capital, as JSX takes a component. */
const TAGS = new Set(["Portal", "TypedErrored"]);
export const RUNTIME = "@reactivescript/runtime";
/** The stamp on a dependency's factory (ref/compile/format.ts). */
export const STAMP = "module.__rxFormat = 3;";
export const local = (name: string) => `${TAGS.has(name) ? "Rt" : "rt"}$${name}`;

/** `code` with the runtime reached as above; `names`: the helpers it imports (sorted), for the module's import line. */
export function link(code: string, dynamic = false): { code: string; names: string[] } {
  const r = parseSync("module.jsx", code, { lang: "jsx", sourceType: "module" });
  if (r.errors.length) throw new Error(`link: the generated module does not parse: ${r.errors[0].message}\n${code}`);
  const edits: [number, number, string][] = [];
  const names = new Set<string>();
  const memberOf = new Set<object>();
  const visit = (n: any, parent: any): void => {
    if (!n || typeof n !== "object") return;
    if (Array.isArray(n)) { for (const x of n) visit(x, parent); return; }
    if ((n.type === "MemberExpression" || n.type === "StaticMemberExpression") && !n.computed && n.object?.type === "Identifier" && n.object.name === "__rt") {
      const name = n.property.name as string;
      memberOf.add(n.object);
      if (name === "B") edits.push([n.object.start, n.object.end, "__app"]);
      else {
        if (!dynamic) { names.add(name); edits.push([n.start, n.end, local(name)]); }
        if (APP_TAKING.has(name)) {
          if (!(parent?.type === "CallExpression" && parent.callee === n)) throw new Error(`link: __rt.${name} takes the app and is not called here:\n${code.slice(Math.max(0, n.start - 80), n.end + 80)}`);
          const open = code.indexOf("(", n.end);
          edits.push([open + 1, open + 1, parent.arguments.length ? "__app, " : "__app"]);
        }
      }
      return;
    }
    if (n.type === "JSXMemberExpression" && n.object?.type === "JSXIdentifier" && n.object.name === "__rt") {
      const name = n.property.name as string;
      if (!dynamic) { names.add(name); edits.push([n.start, n.end, local(name)]); }
      return;
    }
    if (n.type === "Identifier" && n.name === "__rt" && !memberOf.has(n)) { edits.push([n.start, n.end, "__app"]); return; }
    for (const [k, v] of Object.entries(n)) if (k !== "type" && k !== "start" && k !== "end" && v && typeof v === "object") visit(v, n);
  };
  visit(r.program, null);
  edits.sort((a, b) => b[0] - a[0] || b[1] - a[1]);
  let out = code;
  for (const [s, e, t] of edits) out = out.slice(0, s) + t + out.slice(e);
  return { code: out, names: [...names].sort() };
}
/** The module's import of the helpers it names. */
export const importLine = (names: string[]) => names.length ? `import { ${names.map(n => `${n} as ${local(n)}`).join(", ")} } from ${JSON.stringify(RUNTIME)};\n` : "";
