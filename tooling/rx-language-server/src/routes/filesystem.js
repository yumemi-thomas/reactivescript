// filesystem-routing: a routes directory, scanned by the project's own package, or the module that exports its router.
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");
const { posix, rel, code, componentsOf } = require("./common.js");

/** A routes directory, scanned by the project's own filesystem-routing: every `.rx` file a page (its default
 *  component), nested by that package's `buildRouteTree`. Off this thread: the package is an ES module whose scan is
 *  asynchronous, and this is asked synchronously (a build's compile) — in a thread of this process (`scanInThread`),
 *  else in a child process, as it always was. */
function readDirectory(source) {
  // the scan below is the package's convention. A config that gives the plugin its own would be answered with a tree
  // the router does not have, in silence: refused, with the source that reads the router itself
  const config = viteConfigFor(source); const own = config ? ownConvention(fs.readFileSync(config, "utf8")) : [];
  if (own.length) return { kind: "filesystem-routing", nodes: [], through: [], imports: [], problems: [`${path.basename(config)} gives filesystem-routing ${own.map(o => `\`${o}\``).join(" and ")} of its own, and a routes directory is read with the package's convention: put the router in a module (\`export default new PageFileSystemRouter({ dir, extensions, toPath, toRoute })\`), give it to the plugin (\`fileRoutes({ router })\`), and name that module as the source (\`//@ routes ./routes.config.js\`)`] };
  const script = `import { PageFileSystemRouter, buildRouteTree } from "filesystem-routing";
const r = new PageFileSystemRouter({ dir: ${JSON.stringify(source)}, extensions: ["rx"], toRoute: (src, router) => ({ path: router.toPath(src), page: true, src }) });
const strip = n => ({ path: n.path, id: n.id, src: n.src, children: (n.children ?? []).map(strip) });
console.log(JSON.stringify(buildRouteTree((await r.getRoutes()).filter(x => x.page)).map(strip)));`;
  const r = scanned(scanKey(source, script), () => scanInThread(source) ?? spawnSync(process.execPath, ["--input-type=module", "-e", script], { cwd: path.dirname(source), encoding: "utf8" }));
  if (r.status !== 0) return { kind: "filesystem-routing", nodes: [], through: [], imports: [], problems: [`${source}: a routes directory is read with the project's filesystem-routing, which did not run: ${String(r.stderr).trim().split("\n").pop()?.slice(0, 200)}`] };
  const problems = [];
  const node = n => { const file = path.resolve(n.src); const c = componentsOf(file); if (!c.dflt) problems.push(`${posix(path.relative(source, file))} is a route file with no default component`); return { file, name: c.dflt, route: file, id: n.id, path: n.path, children: n.children.map(node) }; };
  return { kind: "filesystem-routing", nodes: JSON.parse(r.stdout.trim().split("\n").pop()).map(node), through: [], imports: ["virtual:file-routes"], problems };
}

/** The scan of `readDirectory`'s script in a thread of this process, waited for here: what the child process prints
 *  (`{ status: 0, stdout }`), without a process to start — 44 ms of a type check of 250, most of them Node's own
 *  start. The package is imported as the script imports it (from the directory's folder), in a thread of its own: no
 *  module of it is loaded here, and what it prints is not this tool's output. undefined — the thread could not be
 *  started, did not answer in 30 s, or the scan threw: the child process is asked, and says what it always said.
 *  RX_ROUTES_THREAD=0: always the child process. */
function scanInThread(source) {
  if (process.env.RX_ROUTES_THREAD === "0") return undefined;
  let worker;
  try {
    const { Worker, MessageChannel, receiveMessageOnPort } = require("node:worker_threads");
    const flag = new Int32Array(new SharedArrayBuffer(4)), { port1, port2 } = new MessageChannel();
    const code = `const { workerData: d } = require("node:worker_threads"), vm = require("node:vm");
const load = vm.compileFunction("return import(spec)", ["spec"], { filename: d.base, importModuleDynamically: vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER });
(async () => {
  const { PageFileSystemRouter, buildRouteTree } = await load("filesystem-routing");
  const r = new PageFileSystemRouter({ dir: d.source, extensions: ["rx"], toRoute: (src, router) => ({ path: router.toPath(src), page: true, src }) });
  const strip = n => ({ path: n.path, id: n.id, src: n.src, children: (n.children ?? []).map(strip) });
  return JSON.stringify(buildRouteTree((await r.getRoutes()).filter(x => x.page)).map(strip));
})().then(text => d.port.postMessage({ text }), () => d.port.postMessage({})).finally(() => { Atomics.store(d.flag, 0, 1); Atomics.notify(d.flag, 0); });`;
    // (a name the script imports is resolved from `base`, a file of the directory's folder: where the child process stands)
    worker = new Worker(code, { eval: true, workerData: { source, base: path.join(path.dirname(source), "[rx-routes].cjs"), flag, port: port2 }, transferList: [port2], stdout: true, stderr: true });
    worker.unref();
    if (Atomics.wait(flag, 0, 0, 30000) === "timed-out") return undefined;
    const text = receiveMessageOnPort(port1)?.message?.text;
    return typeof text === "string" ? { status: 0, stdout: text + "\n", stderr: "" } : undefined;
  } catch { return undefined; }
  finally { try { worker?.terminate(); } catch { /* gone */ } }
}

/** What a scan of a routes directory answers from, all of it: the script (the directory, the convention asked), the
 *  package that scans (its package.json, above the entry the directory's project resolves: real path, time, size), and
 *  every name under the directory, links followed as the package's glob follows them — the scan reads no file's text
 *  (its `toRoute` is the script's own). `undefined`, and nothing is kept: the package does not resolve, or a folder
 *  cannot be listed. */
function scanKey(source, script) {
  let pkg;
  try {   // (the package exports no `./package.json`: found above its entry)
    let dir = path.dirname(fs.realpathSync(require("node:module").createRequire(path.join(path.dirname(source), "package.json")).resolve("filesystem-routing")));
    while (!fs.existsSync(path.join(dir, "package.json")) && path.dirname(dir) !== dir) dir = path.dirname(dir);
    const f = path.join(dir, "package.json"), st = fs.statSync(f); pkg = [f, st.mtimeMs, st.size];
  } catch { return undefined; }
  const names = [], seen = new Set();
  const walk = (dir, rel) => {
    const real = fs.realpathSync(dir); if (seen.has(real)) return; seen.add(real);   // a link back up is listed once
    for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0)) {
      const at = path.join(dir, e.name); let folder = e.isDirectory();
      if (e.isSymbolicLink()) { try { folder = fs.statSync(at).isDirectory(); } catch { folder = false; } }
      names.push(`${rel}/${e.name}${folder ? "/" : ""}`);
      if (folder) walk(at, `${rel}/${e.name}`);
    }
  };
  try { walk(source, ""); } catch { return undefined; }
  return JSON.stringify([script, pkg, names]);
}
/** A scan's answer, kept for this process by `key`: a build compiles each entry under the host's declaration, and each
 *  compile asks whether the declaration is in step with the same tree (`drift`) — a child process each time, the same
 *  answer (a build of an app of 8 modules started 20). A scan that failed is not kept. */
const scans = new Map();
function scanned(key, run) {
  if (key !== undefined && scans.has(key)) return scans.get(key);
  const r = run();
  if (key !== undefined && r.status === 0) { if (scans.size >= 32) scans.clear(); scans.set(key, { status: 0, stdout: r.stdout, stderr: "" }); }
  return r;
}

/** The Vite config a routes directory is scanned under: the nearest `vite.config.*` from the directory upward, as far
 *  as the project's package.json. */
function viteConfigFor(dir) {
  for (let at = dir; ; at = path.dirname(at)) {
    for (const n of ["vite.config.ts", "vite.config.mts", "vite.config.js", "vite.config.mjs", "vite.config.cjs", "vite.config.cts"]) if (fs.existsSync(path.join(at, n))) return path.join(at, n);
    if (fs.existsSync(path.join(at, "package.json")) || path.dirname(at) === at) return undefined;
  }
}
/** What a Vite config gives filesystem-routing beyond the package's own convention — an option the plugin is written
 *  (`toPath:`, `router:`, `routers:`, or the shorthand), not a call of the router's own `toPath` inside `toRoute`. */
function ownConvention(text) {
  const src = code(text).join("\n"); const found = new Set();
  // inside each `fileRoutes( … )`, to its closing parenthesis: another plugin's `router:` is not this one's
  for (const m of src.matchAll(/\bfileRoutes\s*\(/g)) {
    let depth = 1, i = m.index + m[0].length; for (; i < src.length && depth; i++) { if (src[i] === "(") depth++; else if (src[i] === ")") depth--; }
    for (const o of src.slice(m.index + m[0].length, i).matchAll(/(?<![.\w$])(toPath|routers?)\s*(?=[:,}])/g)) found.add(o[1]);
  }
  return [...found];
}

/** A module that exports the project's filesystem-routing router: its routes as the router gives them (its `toPath`,
 *  its `toRoute`), nested by the package's `buildRouteTree`; a route's file is its component's (`$component.src`), else
 *  the file the router scanned for it. In a child process, as a directory is read. */
function readRouter(source) {
  const script = `import { pathToFileURL } from "node:url";
const m = await import(pathToFileURL(${JSON.stringify(source)}).href);
const router = m.default ?? m.router;
if (!router || typeof router.getRoutes !== "function") { console.error("it exports no router: \`export default new PageFileSystemRouter({ … })\` (or one named \`router\`), the one fileRoutes({ router }) is given"); process.exit(3); }
const { buildRouteTree } = await import("filesystem-routing");
const clean = s => typeof s === "string" ? s.split("?")[0] : undefined;
const flat = ((await router.getRoutes()) ?? []).filter(r => r.page).map(r => ({ ...r, __file: clean(r.$component?.src) ?? clean(router.sources?.get(r.path)) }));
const strip = n => ({ path: n.path, id: n.id, src: n.__file, children: (n.children ?? []).map(strip) });
console.log(JSON.stringify(buildRouteTree(flat).map(strip)));`;
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", script], { cwd: path.dirname(source), encoding: "utf8" });
  if (r.status !== 0) return { kind: "filesystem-routing", nodes: [], through: [], imports: [], problems: [`${source}: a router's module is read by importing it${/\.[mc]?ts$/.test(source) ? " (a TypeScript module needs a Node that strips types, 22.18 or later)" : ""}, which did not run: ${String(r.stderr).trim().split("\n").pop()?.slice(0, 300)}`] };
  const problems = [];
  // a route whose component is no `.rx` file (a TSX page beside the `.rx` ones) has no name here: left out, as a
  // TanStack route with no `.rx` component is, its children its parent's
  const node = n => { const file = n.src && n.src.endsWith(".rx") ? path.resolve(path.dirname(source), n.src) : undefined; const c = file ? componentsOf(file) : undefined; if (file && !c.dflt) problems.push(`${rel(path.dirname(source), file)} is a route file with no default component`); return { file, name: c?.dflt, route: file, id: n.id, path: n.path, children: n.children.map(node) }; };
  return { kind: "filesystem-routing", nodes: JSON.parse(r.stdout.trim().split("\n").pop()).map(node), through: [], imports: ["virtual:file-routes"], problems };
}

module.exports = { takes: () => true, read: (source, text) => text === undefined ? readDirectory(source) : readRouter(source), scanKey, scanned, scanInThread };
