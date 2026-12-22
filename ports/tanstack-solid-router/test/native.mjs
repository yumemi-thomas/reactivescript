// The native consumer test. test/native/app.rx imports the port by its package name, installed as an app installs it
// (dist and package.json copied into node_modules, the port's own dependencies nested). It is compiled for the DOM and
// for SSR, rendered by the server runtime for a request URL (the router's provider loads the matches and transfers them
// through Solid's hydration registry, upstream's external-SSR recipe), then hydrated in Chromium at that URL and also
// mounted fresh (ports/hydration-check.mjs: markers adopted and live, nothing reported, clean disposal and remount).
// The probes check the server's values, that hydration asks the backend nothing, client navigation by <Link>, a
// navigation from a handler with a search parameter, path params, a not-found page and the history's back step.
// Rejected variants check what the compiler refuses in such an app; a negative control makes the client history start
// elsewhere than the server rendered, and the shared check must catch it; another takes the R-f fix out of the
// installed build, and the request counts must catch the hydrated mount's loads.
// Usage: node test/native.mjs   (after `node build.mjs`)
import "../../fresh.mjs";
import assert from "node:assert/strict";
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createApp, generateHydrationScript } from "@reactivescript/runtime";
import { chromium } from "playwright";
import { install, compileProgram, checkPage, serverRender } from "../../hydration-check.mjs";

const { app } = createRequire(import.meta.url)("@reactivescript/compiler");
const here = fileURLToPath(new URL(".", import.meta.url));
const port = join(here, "..");
const cache = join(port, ".cache/native");
rmSync(cache, { recursive: true, force: true });

let failures = 0;
const check = (name, ok, detail) => {
  if (!ok) failures++;
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : "\n  " + String(detail).slice(0, 3000).replaceAll("\n", "\n  ")}`);
};

function project(name, edit) {
  const dir = join(cache, name);
  install(dir, [{ name: "@rx-ports/tanstack-solid-router", dir: port, nested: true }]);
  cpSync(join(here, "native"), join(dir, "src"), { recursive: true });
  edit?.(join(dir, "src"));
  return dir;
}

// What the installed declarations say. R-c: `export rootRouteId = coreRootRouteId` is an equation, a `const` of
// router-core's `"__root__"` (TY-2), as upstream re-exports it; the projection's `eq` widened it to `string`. R-d: an
// index signature in api.d.rx (`[key: string]: any`) is every other key of the options, `*` in a printed path; it was a
// field named `[key`. A TypeScript consumer reads the projection (the `rx-projection` condition, as RX tools do).
{
  const dist = join(port, "dist");
  const printed = readdirSync(dist, { recursive: true }).filter(f => f.endsWith(".d.rx")).map(f => [f, readFileSync(join(dist, f), "utf8")]);
  const bad = printed.flatMap(([f, t]) => t.split("\n").filter(l => l.includes('"[')).map(l => `${f}: ${l.slice(0, 200)}`));
  check("no printed signature names a bracketed field (R-d)", !bad.length, bad.join("\n"));
  const route = printed.find(([f]) => f === "index.d.rx")[1].split("\n").find(l => l.startsWith("export pure fn createRoute("));
  check("createRoute's printed signature runs any other key's value (R-d)", route?.includes('[{"args":[[0,0,["*"]]]},[],"opaque"]'), route);
  const dts = readFileSync(join(dist, "index.d.ts"), "utf8");
  check("rootRouteId is declared as upstream's literal (R-c)", dts.includes('export declare const rootRouteId = "__root__";'), dts.split("\n").find(l => l.includes("const rootRouteId")));
  const dir = project("types");
  writeFileSync(join(dir, "consumer.ts"), [
    'import { rootRouteId, type RootRouteId } from "@rx-ports/tanstack-solid-router";',
    "export const id: RootRouteId = rootRouteId;",
    'declare const routeId: "/" | "/posts";',
    "export const same = routeId === rootRouteId;   // upstream: TS2367, the root's id is never a path's",
    "const trail = [rootRouteId];",
    'trail.push("/posts");   // mutable lists widen the literal',
  ].join("\n"));
  writeFileSync(join(dir, "tsconfig.json"), JSON.stringify({ compilerOptions: { strict: true, noEmit: true, module: "nodenext", moduleResolution: "nodenext", skipLibCheck: true, types: [], customConditions: ["rx-projection"] }, files: ["consumer.ts"] }));
  const tsc = spawnSync(process.execPath, [join(port, "../../ref/node_modules/tsrs/bin/tsrs"), "-p", ".", "--pretty", "false"], { cwd: dir, encoding: "utf8" });
  const codes = [...tsc.stdout.matchAll(/consumer\.ts\((\d+),\d+\): error (TS\d+)/g)].map(m => `${m[1]} ${m[2]}`);
  check("a TypeScript consumer reads rootRouteId as upstream's (R-c)", codes.join() === "4 TS2367", tsc.stdout);
}

// A page at a real URL, so the browser history reads a real location: every path answers the page last registered.
// `/__api/<key>` is the backend's request (test/native/backend.js): recorded in `sent`, which a page's load clears.
let page = "";
let sent = [];
const server = createServer((req, res) => {
  if (req.url.startsWith("/__api/")) { sent.push(decodeURIComponent(req.url.slice(7))); res.writeHead(204); res.end(); return; }
  sent = [];
  res.writeHead(200, { "content-type": "text/html" }); res.end(page);
});
await new Promise(done => server.listen(0, "127.0.0.1", done));
const base = `http://127.0.0.1:${server.address().port}`;
const at = path => (body, script) => {
  page = `<!doctype html><html><head></head><body>${body}<script>${script.replaceAll("</script", "<\\/script")}</script></body></html>`;
  return base + path;
};

const text = (p, sel) => p.evaluate(s => document.querySelector(s)?.textContent ?? null, sel);
const until = async (p, what, ok, ms = 4000) => {
  for (let t = 0; t < ms; t += 25) { if (await ok()) return ""; await p.waitForTimeout(25); }
  return `${what} (page: ${(await text(p, "main"))?.slice(0, 300)}, at ${await p.evaluate(() => location.pathname + location.search)})`;
};
const is = (p, sel, value) => until(p, `${sel} is "${value}", was "%"`, async () => (await text(p, sel)) === value)
  .then(async r => r.replace("%", await text(p, sel)));
const click = (p, sel) => p.evaluate(s => { document.querySelector(s).click(); flush(); }, sel);

// The head tags Asset renders (meta, link, style, title) where <HeadContent /> is, in the body, then moves into
// document.head; each once, none left in the body, and the route's own: `want` names the description and title.
const head = (p, want) => p.evaluate(({ description, title, posts }) => {
  const problems = [];
  const one = (sel, ok) => {
    const inHead = document.head.querySelectorAll(sel), inBody = document.body.querySelectorAll(sel);
    if (ok === false) { if (inHead.length || inBody.length) problems.push(`${sel}: ${inHead.length} in head, ${inBody.length} in body, wanted none`); return; }
    if (inHead.length !== 1 || inBody.length) problems.push(`${sel}: ${inHead.length} in head, ${inBody.length} in body, wanted one in head`);
  };
  one(`meta[name="description"][content="${description}"]`);
  one('meta[name="description"]');
  one("title");
  if (document.title !== title) problems.push(`document.title is "${document.title}", wanted "${title}"`);
  one('link[rel="icon"][href="/posts.ico"]', posts);
  one('style[media="all"]', posts);
  if (posts && document.head.querySelector('style[media="all"]')?.textContent !== "#posts { color: rgb(1, 2, 3) }") problems.push("the style's text was not kept");
  return problems.join("; ");
}, want);
const headIs = (p, want) => until(p, `head tags for ${JSON.stringify(want)}: %`, async () => !(await head(p, want)))
  .then(async r => r.replace("%", await head(p, want)));

// The backend's requests since `from` (counts of calls and of sent requests), sorted: the calls of `request` in the
// page, and the requests that reached the server. Read once both stop changing for 100ms, so a load still on its way
// counts where it starts.
const asked = async (p, from = { calls: 0, sent: 0 }) => {
  let last = "", same = 0, now;
  for (let t = 0; t < 4000 && same < 4; t += 25) {
    await p.waitForTimeout(25);
    const calls = await p.evaluate(() => globalThis.__requests ?? []);
    now = { calls, sent: sent.slice() };
    const key = JSON.stringify(now);
    same = key === last ? same + 1 : 0;
    last = key;
  }
  return { calls: now.calls.slice(from.calls).sort(), sent: now.sent.slice(from.sent).sort(), at: { calls: now.calls.length, sent: now.sent.length } };
};
const askedEach = (what, got, want) => ["calls", "sent"].flatMap(k => JSON.stringify(got[k]) === JSON.stringify(want) ? []
  : [`${what}: ${k === "calls" ? "the backend was called for" : "the server was sent"} ${JSON.stringify(got[k])}, wanted ${JSON.stringify(want)}`]);
const loaders = ["post:2", "posts"];   // the matches at /posts/2, each loader once
let mark;                              // where the mount's probes left the counts: the remount's start from there

async function probes(p, { hydrate, step }) {
  const problems = [];
  const fail = x => { if (x) problems.push(x); };
  fail(await headIs(p, { description: "the posts", title: "Posts", posts: true }));
  if (step === "mount") {
    // the server's values, adopted: the list and the post, with no request from the browser when hydrating
    fail(await is(p, "#path", "/posts/2"));
    fail(await is(p, "#page", "posts all"));
    fail(await is(p, "#posts", "first postsecond postthird post"));
    fail(await is(p, "#post", "2: second post"));
    // Hydrating adopts the server's loader data: the router primes its matches from Solid's registry and loads nothing
    // (R-f: it did load each match once more, the priming hidden by the hydration pass's snapshot). A fresh mount loads
    // each matched loader once. Counted as calls and as requests sent, so a run Solid's hydration traces is told apart.
    let now = await asked(p);
    problems.push(...askedEach("the mount", now, hydrate ? [] : loaders));
    // the adopted matches stay live: an invalidation loads each once, and the page keeps its values
    await click(p, "#reload");
    const reloaded = await asked(p, now.at);
    problems.push(...askedEach("an invalidation after the mount", reloaded, loaders));
    fail(await is(p, "#posts", "first postsecond postthird post"));
    fail(await is(p, "#post", "2: second post"));
  } else if (mark) {
    // a fresh remount after disposal loads each match once, and the disposed router asked nothing in between
    problems.push(...askedEach("the remount after disposal", await asked(p, mark), loaders));
  }
  // client navigation by <Link>, then from a handler with a search parameter, a param route, a not-found, and back
  await click(p, "#to-home");
  fail(await is(p, "#page", "home"));
  fail(await is(p, "#path", "/"));
  // the posts route's tags leave with it (Asset's cleanup), the home route's arrive
  fail(await headIs(p, { description: "the home page", title: "Home", posts: false }));
  await click(p, "#to-posts");
  fail(await is(p, "#page", "posts all"));
  fail(await headIs(p, { description: "the posts", title: "Posts", posts: true }));
  fail(await is(p, "#posts", "first postsecond postthird post"));
  await click(p, "#filter");
  fail(await is(p, "#page", "posts second"));
  fail(await is(p, "#posts", "second post"));
  const search = await p.evaluate(() => location.search);
  if (search !== "?q=second") problems.push(`the handler's navigation left the URL's search at "${search}"`);
  await click(p, "#to-post-2");
  fail(await is(p, "#post", "2: second post"));
  fail(await is(p, "#path", "/posts/2"));
  await click(p, "#to-nowhere");
  fail(await is(p, "#missing", "no such page"));
  await p.evaluate(() => history.back());
  fail(await is(p, "#post", "2: second post"));
  if (step === "mount") mark = (await asked(p)).at;
  return problems;
}

function directConstructor(dir, dom) {
  // Disable just the runtime's constructor wrapper in a separate browser bundle.
  // All the other module-level hosts must keep their usual behaviour.
  const direct = join(dir, "direct.js");
  const code = readFileSync(dom, "utf8");
  const before = code.replace("__rt.moduleHost(v$createRouter,", "((f, args) => f(...args))(v$createRouter,");
  assert.notEqual(before, code, "the control finds the module-level router constructor");
  writeFileSync(direct, before);
  return direct;
}

const browser = await chromium.launch();
try {
  const dir = project("app");
  const compiled = await compileProgram(app, join(dir, "src/app.rx"), dir);
  check("the consumer compiles (dom and ssr)", !compiled.error, compiled.error);
  if (!compiled.error) {
    const { html, problems } = await checkPage({
      browser, createApp, generateHydrationScript, dir, dom: compiled.dom, ssr: compiled.ssr, probes,
      url: "http://localhost/posts/2", serve: at("/posts/2"), settle: 150,
    });
    const text = html.replace(/<!--[^]*?-->/g, "");   // Solid's hydration markers sit between a text's parts
    check("server render at /posts/2: the layout, the list and the post from their loaders", text.includes("first post") &&
      text.includes("third post") && text.includes("2: second post") && text.includes('data-check="post"'), text.slice(0, 1500));
    // Asset's tags, rendered in place by the server (the client moves them into document.head)
    check("server render at /posts/2: the posts route's <Asset> tags", ["<title", ">Posts</title>", 'content="the posts"', 'href="/posts.ico"',
      "#posts { color: rgb(1, 2, 3) }"].every(t => text.includes(t)), text.slice(0, 1500));
    check("hydrated and fresh mounts (development and production): adopted, live, quiet, navigable, disposable", !problems.length, problems.join("\n"));
    const shimOnly = await checkPage({
      browser, createApp, generateHydrationScript, dir, dom: directConstructor(dir, compiled.dom), ssr: compiled.ssr, probes,
      url: "http://localhost/posts/2", serve: at("/posts/2"), settle: 150,
    });
    check("R-f: the router protects calls outside the module setup wrapper",
      !shimOnly.problems.length, shimOnly.problems.join("\n"));
    // two server renders at once, at different URLs: each request's module state makes its own router and history
    const both = await Promise.all(["2", "3"].map(id => serverRender(createApp, compiled.ssr, { url: `http://localhost/posts/${id}` })));
    const own = both.map(r => r.html.replace(/<!--[^]*?-->/g, ""));
    check("concurrent server renders at /posts/2 and /posts/3: each its own router's data", !both.some(r => r.errors.length) &&
      own[0].includes("2: second post") && !own[0].includes("3: third post") && own[1].includes("3: third post") && !own[1].includes("2: second post"),
      both.map(r => r.errors.join(" | ") || r.html.slice(0, 600)).join("\n"));
  }

  // rejected variants: what the compiler refuses in such an app
  const rejects = [
    ["a hook outside <RouterProvider>", "CONTEXT_NOT_FOUND", s => s.replace("<RouterProvider router={router} />", "<RouterProvider router={router} />\n  <Root />")],
    ["a route component given to the RX wrapper, whose signature says nothing of where it renders", "COMPONENT_AS_VALUE",
      s => s.replace('import { createRouter, createRootRoute, createRoute } from "@rx-ports/tanstack-solid-router/api"',
        'import { createRouter, createRootRoute } from "@rx-ports/tanstack-solid-router/api"\nimport { createRoute } from "@rx-ports/tanstack-solid-router"')],
    ["navigating while rendering (useNavigate's function is a command)", "IO_IN_REACTIVE", s => s.replace('<h1 id="page">posts {search.q ?? "all"}</h1>', '<h1 id="page">posts {navigate({ to: "/posts" })}</h1>')],
    // R-g: the router useRouter() answers, and the one createRouter() makes, are declared (api.d.rx `AnyRouter`): a method
    // that answers nothing or a promise of nothing is a command, never called while rendering
    ["invalidating while rendering (useRouter()'s router)", "IO_IN_REACTIVE", s => s.replace('<h1 id="page">posts {search.q ?? "all"}</h1>', '<h1 id="page">posts {router.invalidate()}</h1>')],
    ["navigating while rendering (useRouter()'s router)", "IO_IN_REACTIVE", s => s.replace('<h1 id="page">posts {search.q ?? "all"}</h1>', '<h1 id="page">posts {router.navigate({ to: "/" })}</h1>')],
    ["a command taken off useRouter()'s router and called while rendering", "IO_IN_REACTIVE", s => s.replace("  router = useRouter()\n", "  router = useRouter()\n  reload = router.invalidate\n").replace('<h1 id="page">posts {search.q ?? "all"}</h1>', '<h1 id="page">posts {reload()}</h1>')],
    ["the history's back step while rendering (createRouter()'s router)", "IO_IN_REACTIVE", s => s.replace("<RouterProvider router={router} />", "<RouterProvider router={router} />\n  <p>{router.history.back()}</p>")],
    ["clearing the cache while rendering (createRouter()'s router)", "IO_IN_REACTIVE", s => s.replace("<RouterProvider router={router} />", "<RouterProvider router={router} />\n  <p>{router.clearCache()}</p>")],
    ["subscribing to the router while rendering (what it answers undoes it)", "IO_IN_REACTIVE", s => s.replace("  router = useRouter()\n", "  router = useRouter()\n  stop = router.subscribe(\"onResolved\", () => {})\n").replace('<h1 id="page">posts {search.q ?? "all"}</h1>', '<h1 id="page">posts {stop ? "on" : "off"}</h1>')],
    // a method that answers a value but changes the router is declared `io` (MO-10b): still a command
    ["preloading a route while rendering (preloadRoute runs its loaders; it answers the matches)", "IO_IN_REACTIVE", s => s.replace('<h1 id="page">posts {search.q ?? "all"}</h1>', '<h1 id="page">posts {await router.preloadRoute({ to: "/posts/1" }) ? "warm" : "cold"}</h1>')],
    ["a transition started while rendering (startTransition runs its function; it answers a boolean)", "IO_IN_REACTIVE", s => s.replace("  router = useRouter()\n", "  router = useRouter()\n  { startTransition } = router\n").replace('<h1 id="page">posts {search.q ?? "all"}</h1>', '<h1 id="page">posts {await startTransition(() => {}, []) ? "a" : "b"}</h1>')],
    ["a view transition started while rendering (createRouter()'s router)", "IO_IN_REACTIVE", s => s.replace("<RouterProvider router={router} />", "<RouterProvider router={router} />\n  <p>{router.startViewTransition(() => undefined) ? \"on\" : \"off\"}</p>")],
    ["awaiting the router's invalidation in an action with no catch (its promise rejects)", "UNCAUGHT_ACTION_FAILURE", s => s.replace("  router = useRouter()\n", "  router = useRouter()\n  action reload() { await router.invalidate() }\n").replace('onClick={() => { router.invalidate() }}', "onClick={() => reload()}")],
    // A protected first application must not hide the same route's failure at another application.
    ...["{...opts}", "{...{ router: router }}", "router={undefined} {...opts}"].map(attrs =>
      [`a second provider outside the boundary with ${attrs}`, "UNHANDLED_FAILURE",
       s => s.replace("component Home() {\n", "component Home() {\n  greeting = await request(\"hello\")\n").replace('<h1 id="page">home</h1>', '<h1 id="page">home {greeting}</h1>')
        .replace("export pure fn request(key: string): Promise<any>", "export pure fn request(key: string): Promise<any> rejects(Error)")
        .replace("export default component App() {", "opts = { router: router }\nexport default component App() {")
        .replace("<RouterProvider router={router} />", `errored fallback(e: Error) { <p>{e.message}</p> } {
    loading fallback { <p>waiting</p> } { <RouterProvider router={router} /> }
  }
  <RouterProvider ${attrs} />`)]),
    ["a route component's failure with no boundary above the provider", "UNHANDLED_FAILURE",
      s => s.replace("component Home() {\n", "component Home() {\n  greeting = await request(\"hello\")\n").replace('<h1 id="page">home</h1>', '<h1 id="page">home {greeting}</h1>')
        .replace("export pure fn request(key: string): Promise<any>", "export pure fn request(key: string): Promise<any> rejects(Error)")],
    ["a route component's failure under an app's own <Outlet /> wrapper, with no boundary", "UNHANDLED_FAILURE",
      s => s.replace("component Home() {\n", "component Slot() {\n  <main><Outlet /></main>\n}\n\ncomponent Home() {\n  greeting = await request(\"hello\")\n")
        .replace('<h1 id="page">home</h1>', '<h1 id="page">home {greeting}</h1>').replace("  <Outlet />\n}\n\ncomponent Slot", "  <Slot />\n}\n\ncomponent Slot")
        .replace("export pure fn request(key: string): Promise<any>", "export pure fn request(key: string): Promise<any> rejects(Error)")],
    // R-g follow-up (S-module-70): a method's callback parameters are call positions; a command given an action while
    // rendering is the command's call, and a rejecting action given to a listener that answers nothing is dropped
    ["an action given to the router's batch while rendering (batch runs it; a command given an action)", "IO_IN_REACTIVE", s => s.replace("  router = useRouter()\n", "  router = useRouter()\n  source hits := 0\n  action bump() { hits := hits + 1 }\n").replace('<h1 id="page">posts {search.q ?? "all"}</h1>', '<h1 id="page">posts {router.batch(bump)} {hits}</h1>')],
    ["a rejecting action given to the router's subscribe (its listener answers nothing: the promise is dropped)", "REJECTION_DROPPED", s => s.replace("export default component App() {\n", "export default component App() {\n  action go() rejects(Error) { await router.invalidate() }\n  effect () {\n    let stop = router.subscribe(\"onResolved\", go)\n    return () => { stop() }\n  }\n")],
  ];
  // R-g: what stays accepted on the router: its fields and the methods that answer a value read while rendering, its
  // commands called from a handler, an action (awaited, caught) and an effect
  const accepts = [
    ["reads of useRouter()'s router while rendering (state, buildLocation, matchRoute, isServer, basepath)",
      s => s.replace('<h1 id="page">posts {search.q ?? "all"}</h1>', '<h1 id="page">posts {search.q ?? "all"} {router.state.location.pathname} {router.buildLocation({ to: "/posts" }).href} {router.matchRoute({ to: "/posts" }) ? "here" : "away"} {router.isServer ? "server" : "client"} {router.basepath}</h1>')],
    ["the router's invalidation awaited in an action that catches it",
      s => s.replace("  router = useRouter()\n", "  router = useRouter()\n  source failed := false\n  action reload() {\n    try { await router.invalidate() } catch (e) { failed := true }\n  }\n").replace('onClick={() => { router.invalidate() }}', "onClick={() => reload()}")],
    ["a subscription from an effect whose cleanup undoes it, its listener writing a source",
      s => s.replace("  router = useRouter()\n", "  router = useRouter()\n  source resolved := 0\n  effect () {\n    let stop = router.subscribe(\"onResolved\", () => { resolved := n => n + 1 })\n    return () => { stop() }\n  }\n")],
    ["a route preloaded from a handler, its matches awaited in an action that catches",
      s => s.replace("  router = useRouter()\n", "  router = useRouter()\n  source warm := false\n  action preload() {\n    try {\n      let ms = await router.preloadRoute({ to: \"/posts/1\" })\n      warm := !!ms\n    } catch (e) { warm := false }\n  }\n")
        .replace('onClick={() => { router.invalidate() }}', 'onClick={() => { router.preloadRoute({ to: "/posts/2" }); preload() }}')],
    ["a navigation from an effect, and the history's back step from a handler (createRouter()'s router)",
      s => s.replace("  router = useRouter()\n", "  router = useRouter()\n  effect () { router.navigate({ to: \"/posts\", search: { q: \"second\" } }) }\n")
        .replace("<RouterProvider router={router} />", "<RouterProvider router={router} />\n  <button onClick={() => { router.history.back() }}>back</button>")],
    // R-g follow-up (S-module-70): an action at the router's `handler` listener, and a synchronous function given to
    // startTransition from a handler (the promise it answers is its own, not the callback's)
    ["an action subscribed from an effect (subscribe's listener is a `handler`), and a transition started from a handler",
      s => s.replace("  router = useRouter()\n", "  router = useRouter()\n  source hits := 0\n  action bump() { hits := hits + 1 }\n  effect () {\n    let stop = router.subscribe(\"onResolved\", bump)\n    return () => { stop() }\n  }\n")
        .replace('onClick={() => { router.invalidate() }}', 'onClick={() => { router.startTransition(() => {}, []) }}')],
  ];
  for (const [i, [what, edit]] of accepts.entries()) {
    let applied = true;
    const v = project(`accept-${i}`, src => {
      const file = join(src, "app.rx");
      const before = readFileSync(file, "utf8"), after = edit(before);
      applied = after !== before;
      writeFileSync(file, after);
    });
    const out = JSON.parse(app(join(v, "src/app.rx"), "dom"));
    check(`accepted: ${what}`, applied && out.modules && !(out.diagnostics ?? []).length,
      applied ? JSON.stringify((out.diagnostics ?? []).map(d => `${d.line} ${d.code} ${d.msg ?? d.message}`)) : "the edit did not apply");
  }
  for (const [i, [what, code, edit]] of rejects.entries()) {
    const v = project(`reject-${i}-${code}`, src => {
      const file = join(src, "app.rx");
      const edited = edit(readFileSync(file, "utf8"));
      if (code === "UNHANDLED_FAILURE" && what.includes("wrapper")) { const root = /component Root\(\) \{([^]*?)\n\}\n/.exec(edited)?.[1] ?? ""; assert.ok(root.includes("<Slot />") && !root.includes("<Outlet />"), "the variant applies the wrapper in Root"); }
      writeFileSync(file, edited);
      const decl = join(src, "backend.d.rx");
      writeFileSync(decl, edit(readFileSync(decl, "utf8")));
    });
    const out = JSON.parse(app(join(v, "src/app.rx"), "dom"));
    const codes = (out.diagnostics ?? []).map(d => d.code);
    check(`rejected: ${what} (${code})`, !out.modules && codes.includes(code), JSON.stringify((out.diagnostics ?? []).map(d => `${d.line} ${d.code} ${d.msg ?? d.message}`)));
  }

  // negative control: the browser's history starts at / while the server rendered /posts/2; the check must catch it
  const control = project("control", src => {
    const file = join(src, "backend.js");
    writeFileSync(file, readFileSync(file, "utf8").replace("if (typeof window !== \"undefined\") return createBrowserHistory();",
      "if (typeof window !== \"undefined\") return createMemoryHistory({ initialEntries: [\"/\"] });"));
  });
  const cc = await compileProgram(app, join(control, "src/app.rx"), control);
  if (cc.error) check("negative control compiles", false, cc.error);
  else {
    const { problems } = await checkPage({ browser, createApp, generateHydrationScript, dir: control, dom: cc.dom, ssr: cc.ssr,
      url: "http://localhost/posts/2", serve: at("/posts/2"), settle: 150, modes: ["development"] });
    const hydrated = problems.filter(p => p.includes("hydrated"));
    check("negative control: a client history elsewhere than the server's render is caught when hydrating", hydrated.length > 0, problems.join("\n"));
  }

  // R-f: remove the router shim from this installation. The runtime alone must protect module setup.
  const unfixed = project("control-rf", src => {
    for (const build of ["browser", "server"]) {
      const file = join(src, "../node_modules/@rx-ports/tanstack-solid-router/dist", build, "api.js");
      const code = readFileSync(file, "utf8");
      const without = code.replace("if (!sharedConfig.hydrating) return upstreamCreateRouter(options);", "return upstreamCreateRouter(options);");
      assert.notEqual(without, code, `the control finds the fix in ${build}/api.js`);
      writeFileSync(file, without);
    }
  });
  const uc = await compileProgram(app, join(unfixed, "src/app.rx"), unfixed);
  if (uc.error) check("negative control (R-f) compiles", false, uc.error);
  else {
    const run = dom => checkPage({ browser, createApp, generateHydrationScript, dir: unfixed, dom, ssr: uc.ssr, probes,
      url: "http://localhost/posts/2", serve: at("/posts/2"), settle: 150 });
    const runtimeOnly = await run(uc.dom);
    check("R-f: module setup alone protects the router without its own snapshot workaround",
      !runtimeOnly.problems.length, runtimeOnly.problems.join("\n"));

    const { problems } = await run(directConstructor(unfixed, uc.dom));
    const want = mode => [`${mode}, hydrated: the mount: the backend was called for ${JSON.stringify(loaders)}`,
      `${mode}, hydrated: the mount: the server was sent ${JSON.stringify(loaders)}`];
    const caught = ["development", "production"].flatMap(want).every(w => problems.some(p => p.startsWith(w)));
    const others = problems.filter(p => !p.includes("hydrated: the mount: "));
    check("negative control (R-f): without the fix, the hydrated mount's loads are caught (calls and requests sent), and only they",
      caught && !others.length, problems.join("\n"));
  }
} finally {
  await browser.close();
  server.close();
}
if (failures) { console.log(`${failures} failed`); process.exit(1); }
console.log("native consumer: all checks pass");
