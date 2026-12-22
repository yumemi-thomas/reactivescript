// Explicit instances, no providers (spec/09 MO-12e): test/instances/app.rx imports the installed Router and Query
// ports and gives each hook its instance — useRouterState `{ router }` (directly, through an .rx hook that forwards its
// options, and from a props field its type requires), useQueryClient(client) — and renders neither provider. The
// compiler must accept it, and the server render must read the given instances. Each failure control leaves an
// instance out (no options, a missing field, `undefined`, an optional or `any`-typed prop, a spread after the field, a
// conditional, a value that may be nothing) and must be refused with CONTEXT_NOT_FOUND.
// Usage: node test/instances.mjs   (after `npm run build` here and in ../tanstack-solid-query)
import "../../fresh.mjs";
import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createApp } from "@reactivescript/runtime";
import { install, compileProgram, serverRender } from "../../hydration-check.mjs";

const { app } = createRequire(import.meta.url)("@reactivescript/compiler");
const here = fileURLToPath(new URL(".", import.meta.url));
const port = join(here, "..");
const cache = join(port, ".cache/instances");
rmSync(cache, { recursive: true, force: true });

let failures = 0;
const check = (name, ok, detail) => {
  if (!ok) failures++;
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : "\n  " + String(detail).slice(0, 3000).replaceAll("\n", "\n  ")}`);
};

function project(name, edit) {
  const dir = join(cache, name);
  install(dir, [
    { name: "@rx-ports/tanstack-solid-router", dir: port, nested: true },
    { name: "@rx-ports/tanstack-solid-query", dir: join(port, "../tanstack-solid-query"), nested: true },
  ]);
  cpSync(join(here, "instances"), join(dir, "src"), { recursive: true });
  if (edit) { const file = join(dir, "src/app.rx"); writeFileSync(file, edit(readFileSync(file, "utf8"))); }
  return dir;
}

// the installed signatures carry the conditions
const routerSig = readFileSync(join(port, "dist/index.d.rx"), "utf8");
check("installed Router: useRouterState says uses(…#router unless opts.router)",
  /export pure fn useRouterState\([^\n]*uses\(\.\/api\.d\.rx#router unless opts\.router\)/.test(routerSig), routerSig.split("\n").find(l => l.includes("fn useRouterState(")));
const querySig = readFileSync(join(port, "../tanstack-solid-query/dist/index.d.rx"), "utf8");
check("installed Query: useQueryClient says uses(…#client unless queryClient)",
  /export pure fn useQueryClient\([^\n]*uses\(\.\/context\.d\.rx#client unless queryClient\)/.test(querySig), querySig.split("\n").find(l => l.includes("fn useQueryClient(")));

const dir = project("app");
const compiled = await compileProgram(app, join(dir, "src/app.rx"), dir);
check("accepted: every hook given its instance, no provider (dom and ssr)", !compiled.error, compiled.error);
if (!compiled.error) {
  const { html, errors } = await serverRender(createApp, compiled.ssr, { url: "http://localhost/" });
  const text = html.replace(/<!--[^]*?-->/g, "");
  check("server render: the given router's path, through the hook, an .rx hook and a typed prop; the given client",
    ["path /start", "via /start", "typed /start", "own client"].every(t => text.includes(t)), text.slice(0, 1500));
  check("server render: nothing reported (no provider warning, no throw)", !errors.length, errors.join("\n"));
}

const P = "useRouterState({ router: router, select: (s: any) => s.location.pathname })";
const rejects = [
  ["useRouterState with no options", s => s.replace(P, "useRouterState()")],
  ["useRouterState with options that carry no router", s => s.replace(P, "useRouterState({ select: (s: any) => s.location.pathname })")],
  ["useRouterState with `router: undefined`", s => s.replace(P, "useRouterState({ router: undefined })")],
  ["useRouterState with a spread after the router", s => s.replace(P, "useRouterState({ router: router, ...extra })").replace("export default component App() {\n", "export default component App() {\n  extra = makeClient(peek(QueryClient))\n")],
  ["useRouterState with a conditional that may leave the router out", s => s.replace(P, "useRouterState(history ? { router: router } : {})")],
  ["an .rx hook given no router", s => s.replace("pathOf({ router: router })", "pathOf({})")],
  ["an optional typed prop", s => s.replace("props: { router: Instance }", "props: { router?: Instance }")],
  ["an indexed optional prop", s => s.replace("props: { router: Instance }", "props: { router?: Instance }").replace("props.router", 'props["router"]')],
  ["a defaulted options object lacking a router", s => s.replace("props: { router: Instance }", "props: { router: Instance; options?: { router?: Instance } }")
    .replace("  path = useRouterState({ router: props.router,", '  opts = props.options ?? {}\n  path = useRouterState({ router: opts["router"],')],
  ["an indexed undefined field", s => s.replace(P, 'useRouterState({ router: bag["router"] })').replace("export default component App() {", "export default component App() {\n  bag = { router: undefined }")],
  ["a required prop typed `any`", s => s.replace("props: { router: Instance }", "props: { router: any }")],
  ["a required prop whose type admits undefined", s => s.replace("props: { router: Instance }", "props: { router: Instance | undefined }")],
  ["useQueryClient with no client", s => s.replace("useQueryClient(client)", "useQueryClient()")],
  ["useQueryClient with an alias of `undefined`", s => s.replace("own = useQueryClient(client)", "none = undefined\n  own = useQueryClient(none)")],
];
for (const [i, [what, edit]] of rejects.entries()) {
  let applied = true;
  const v = project(`reject-${i}`, s => { const t = edit(s); applied = t !== s; return t; });
  const out = JSON.parse(app(join(v, "src/app.rx"), "dom"));
  const codes = (out.diagnostics ?? []).map(d => d.code);
  check(`rejected: ${what} (CONTEXT_NOT_FOUND)`, applied && !out.modules && codes.includes("CONTEXT_NOT_FOUND"),
    applied ? JSON.stringify((out.diagnostics ?? []).map(d => `${d.line} ${d.code} ${d.msg ?? d.message}`)) : "the edit did not apply");
}

if (failures) { console.log(`${failures} failed`); process.exit(1); }
console.log("explicit instances: all checks pass");
