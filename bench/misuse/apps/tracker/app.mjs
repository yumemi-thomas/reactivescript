// The combined tracker app: ports/tracker's sources (vendored in src/), on the native RX ports of TanStack Router,
// TanStack Query, Formisch and Solid Primitives (compiler-generated signatures: the same in both declaration modes) and
// its JavaScript boundaries: @tracker/domain's ./api subpath (api.js), the app's client.js and history.js, the features'
// ids.js, and the valibot package (reviewed: the .d.rx files in the sources; generated: MO-8l's drafts).
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import * as h from "../../lib/harness.mjs";
import { install, build, portHashes } from "./stage.mjs";

const FEATURES = ["board", "issue", "login", "shell", "session", "index"].map(f => `packages/features/src/${f}.rx`);
const entries = ["app/app.rx", ...FEATURES, "packages/domain/src/index.rx", "packages/ui/src/index.rx"];

export default {
  title: "Tracker (ports/tracker on the native ports, with JS boundaries)",
  library: "tracker",
  entries,
  runEntry: "app/app.rx",
  spa: false,
  boundaries: {
    "@rx-ports/tanstack-solid-router": "native", "@rx-ports/tanstack-solid-query": "native", "@rx-ports/formisch": "native",
    "@rx-ports/solid-primitives": "native", "@tracker/domain": "native", "@tracker/ui": "native", "@tracker/features": "native",
    "@tracker/domain/api": "js-local", "./client.js": "js-local", "./history.js": "js-local", "./ids.js": "js-local", "valibot": "js-package",
  },
  ports: portHashes,
  stage(dir, mode) {
    install(dir);
    if (mode === "reviewed") { const b = build(dir); if (b.error) throw new Error("the tracker's packages did not build: " + b.error); }
  },
  // generated: the reviewed declarations of JS removed and the local modules drafted, the packages built on those drafts,
  // then MO-8l's package drafts (valibot) written as rx-tsc and the build tools write them
  // Harness correction (2026-12-14, the after run): the package drafts are written before the packages build, as rx-tsc,
  // the language server and the Vite plugin write them before a build. The baseline built first, so @tracker/features
  // read valibot with no declaration at all (every call io), its build failed and the app read no signature for it
  // (MODULE_NOT_FOUND): an artefact of the order, not of the drafts.
  generate(dir) {
    const first = h.generate(dir, []);
    const r = spawnSync(process.execPath, [path.join(h.here, "lib/generate.cjs"), dir, JSON.stringify(entries.map(e => path.join(dir, e))), "[]"], { encoding: "utf8", env: { ...process.env, RXC: h.rxc }, maxBuffer: 1 << 26 });
    let second; try { second = JSON.parse(r.stdout); } catch { second = { error: (r.stderr || r.stdout).slice(0, 2000) }; }
    const b = build(dir);
    return { removed: first.removed, locals: first.locals, packages: second.packages, drafts: { ...first.drafts, ...second.drafts }, error: b.error ?? first.error ?? second.error, built: b.built };
  },
  // the entries MO-8l's package drafts are made for (generate above; h.redraft after a case's edits)
  draftEntries: entries,
  // a case that edits a package's source runs on that package rebuilt (a refused build is "not compiled")
  prepare: dir => build(dir),
  async drive(rn) {
    const dir = rn.dir;
    const ssr = h.compile(path.join(dir, "app/app.rx"), "ssr", false);
    if (!ssr.file) throw new Error("not compiled: " + JSON.stringify(ssr).slice(0, 400));
    const client = rn.client(true);
    const rt = await import(pathToFileURL(path.join(dir, "node_modules/@reactivescript/runtime/dist/server.js")).href);
    const main = (await import(pathToFileURL(ssr.file).href)).default;
    const { startBackend } = await import(pathToFileURL(path.join(dir, "server/backend.mjs")).href + "?" + Math.random());
    let origin = "", rendered = 0;
    const backend = await startBackend({ test: true, page: (rq, res) => {
      if (rq.url === "/client.js") { res.writeHead(200, { "content-type": "text/javascript" }); return res.end(client); }
      if (rq.url === "/favicon.ico") { res.writeHead(404); return res.end(); }
      res.writeHead(200, { "content-type": "text/html" });
      res.write(`<!doctype html><html><head><meta charset="utf-8">${rt.generateHydrationScript()}</head><body><div id="app">`);
      try {
        const app = rt.createApp({ request: new Request(origin + rq.url, { headers: { cookie: rq.headers.cookie ?? "" } }) });
        let first = true;
        app.stream(main(app), { write: s => { res.write(s); if (first) { first = false; } }, end: () => { rendered = backend.log.length; res.end(`</div><script type="module" src="/client.js"></script></body></html>`); } });
      } catch (e) { rn.problems.push({ type: "server", text: "server: " + e.message }); res.end(`</div><script type="module" src="/client.js"></script></body></html>`); }
    } });
    origin = backend.origin;
    rn.servers.push({ close: () => backend.close() });
    const p = await rn.page();
    const text = sel => p.evaluate(s => document.querySelector(s)?.textContent ?? null, sel);
    const attr = (sel, n) => p.evaluate(([s, a]) => document.querySelector(s)?.getAttribute(a) ?? null, [sel, n]);
    const rows = () => p.evaluate(() => [...document.querySelectorAll("#issues li")].map(li => li.dataset.id + ":" + li.querySelector("[data-status]")?.dataset.status + ":" + li.querySelector(".title")?.textContent).join("|"));
    const ids = async () => (await rows()).split("|").map(r => r.split(":")[0]).join(",");
    const is = (sel, v) => rn.until(async () => (await text(sel)) === v);
    const go = async url => { await p.goto(origin + url); await p.waitForFunction(() => window.__mounted, null, { timeout: 10000 }).catch(() => rn.problems.push({ type: "error", text: "the client never mounted" })); };
    const held = m => rn.until(async () => backend.waiting(m) >= 1);

    // an anonymous visitor, then a sign-in (form, then server)
    await go("/");
    rn.check("ssr+hydrate: an anonymous visitor is asked to sign in", await rn.until(async () => /Sign in to see your projects/.test(await text("#title") ?? "")), await text("#app"));
    await go("/login");
    await p.click("#sign-in");
    rn.check("login: an empty name is refused by the form", await is("#name-error", "your name is required"), await text("#app"));
    await p.fill("#name", "mallory");
    await p.click("#sign-in");
    rn.check("login: an unknown name is refused by the server", await is("#login-error", "no such user"), await text("#app"));
    await p.fill("#name", "alice");
    await p.click("#sign-in");
    rn.check("login: alice lands on her first project's board", await rn.until(async () => (await text("#who")) === "alice" && (await ids()) === "1,2,3,4,5"), await text("#app"));
    // the board, server-rendered for her and hydrated: nothing asked again
    backend.log.length = 0;
    await go("/projects/core");
    rn.check("ssr+hydrate: the board renders for the session", await rn.until(async () => (await text("#total")) === "12 issues" && (await ids()) === "1,2,3,4,5" && (await text("#who")) === "alice"), await text("#app"));
    const html = await p.evaluate(() => fetch(location.href).then(r => r.text()));
    if (process.env.TRACKER_DUMP) (await import("node:fs")).writeFileSync(process.env.TRACKER_DUMP, html);
    rn.check("ssr: the server's page has the board for the session", /12 issues/.test(html.replace(/<!--.*?-->/g, "")) && /id="who"[^>]*>alice/.test(html.replace(/<!--.*?-->/g, "")), html.replace(/<script[\s\S]*?<\/script>/g, "").slice(0, 600));
    backend.log.length = 0;
    await go("/projects/core");
    await p.waitForTimeout(200);
    // what the browser asked after the server's render ended (the render's own requests come first)
    const asked = backend.log.slice(rendered).filter(l => l.startsWith("GET /api/")).sort();
    rn.check("hydrate: hydrating asks the server nothing", asked.length === 0, JSON.stringify(asked));
    await p.click("#next");
    rn.check("pager: page 2 in the URL", await rn.until(async () => (await ids()) === "6,7,8,9,10" && (await p.evaluate(() => location.search)).includes("page=2")), await rows());
    await p.click("#filter-done");
    rn.check("filter: done issues only", await rn.until(async () => (await attr("#issues", "data-status")) === "done" && (await ids()) === "3,6,9,12"), await rows());
    await p.click("#filter-all");
    await rn.until(async () => (await ids()) === "1,2,3,4,5");
    // a search whose stale reply comes last
    const ex = /q=ex$/;
    backend.hold(ex);
    await p.fill("#search", "ex");
    await p.waitForTimeout(300);
    await p.fill("#search", "exp");
    const shown = await rn.until(async () => (await attr("#issues", "data-q")) === "exp" && (await ids()) === "3");
    const stale = backend.release(ex);
    await p.waitForTimeout(200);
    rn.check("search: latest wins (a stale reply is dropped)", shown && stale > 0 && (await attr("#issues", "data-q")) === "exp" && (await ids()) === "3", `${stale} ${await rows()}`);
    await p.fill("#search", "");
    await rn.until(async () => (await ids()) === "1,2,3,4,5");
    await p.evaluate(() => history.back());
    rn.check("search: back restores the search box from the URL", await rn.until(async () => (await attr("#issues", "data-q")) === "exp") && (await p.inputValue("#search")) === "exp", await p.inputValue("#search").catch(() => "?"));
    await p.evaluate(() => history.forward());
    await rn.until(async () => (await ids()) === "1,2,3,4,5");
    // a status change: shown at once, kept; a declined one undone with its message
    backend.hold("PATCH /api/issues/1");
    await p.click('li[data-id="1"] [data-status]');
    const guessed = await rn.until(async () => (await attr('li[data-id="1"] [data-status]', "data-status")) === "doing");
    await held("PATCH /api/issues/1");
    backend.release("PATCH /api/issues/1");
    await p.waitForTimeout(300);
    rn.check("status: the change shows at once and is kept", guessed && (await attr('li[data-id="1"] [data-status]', "data-status")) === "doing" && backend.issue(1).status === "doing", await rows());
    backend.hold("PATCH /api/issues/1");
    await p.click('li[data-id="1"] [data-status]');
    await held("PATCH /api/issues/1");
    backend.release("PATCH /api/issues/1", { fail: true });
    rn.check("status: a declined change is undone with the server's message", await rn.until(async () => (await attr('li[data-id="1"] [data-status]', "data-status")) === "doing" && (await text("#board-error")) === "the server failed"), await rows() + " " + await text("#board-error"));
    // reorder by drag and by keyboard
    await p.dragAndDrop('li[data-id="3"]', 'li[data-id="1"]');
    rn.check("move: a dragged row moves and the old message clears", await rn.until(async () => (await ids()) === "3,1,2,4,5") && !(await text("#board-error")), await rows());
    await p.waitForTimeout(200);
    await p.evaluate(() => document.querySelector('#issues li[data-id="3"]').click());
    await p.click("#title");
    await p.keyboard.press("j");
    await rn.until(async () => (await attr("#issues li.cursor", "data-id")) === "1");
    await p.keyboard.press("Alt+ArrowUp");
    await p.waitForTimeout(300);
    const order = (await (await p.evaluate(() => fetch("/api/projects/core/issues").then(r => r.json()))).items).map(i => i.id).join(",");
    rn.check("move: the keyboard move reaches the server", await rn.until(async () => (await ids()) === "1,3,2,4,5") && order === "1,3,2,4,5", `${await ids()} server ${order}`);
    // another user's write arrives as an event
    backend.write(4, { title: "billing is fixed" });
    rn.check("live: another user's rename arrives", await rn.until(async () => (await rows()).includes("4:open:billing is fixed")), await rows());
    // create
    await p.click("#add");
    rn.check("create: an empty title is refused by the form", await is("#new-title-error", "a title is required"), await text("#new-issue"));
    backend.hold("POST /api/projects/core/issues");
    await p.fill("#new-title", "fresh issue");
    await p.click("#add");
    const placeholder = await rn.until(async () => (await rows()).split("|")[0].endsWith(":open:fresh issue"));
    await held("POST /api/projects/core/issues");
    backend.release("POST /api/projects/core/issues");
    rn.check("create: a placeholder, then the server's row, the total and a reset form", placeholder && await rn.until(async () => (await text("#total")) === "13 issues" && await p.evaluate(() => !!document.querySelector("#issues li:first-child a"))) && (await p.inputValue("#new-title")) === "", `${await rows()} ${await text("#total")}`);
    // the issue page by Enter on the cursor's row (#1)
    await p.click("#title");
    await p.keyboard.press("Enter");
    rn.check("issue: Enter opens the cursor's issue", await is("#issue #title", "#1 login fails"), await text("#app"));
    await p.fill("#rename-title", "login works");
    await p.click("#save");
    rn.check("issue: a rename is saved", await is("#saves", "1 saved") && backend.issue(1).title === "login works", await text("#issue"));
    await p.fill("#rename-title", "");
    await p.click("#save");
    rn.check("issue: an empty title is refused by the form", await is("#rename-error", "a title is required"), await text("#issue"));
    await p.click("#back");
    rn.check("issue: the board shows the rename", await rn.until(async () => (await rows()).includes("1:doing:login works")), await rows());
    // another project: the board's state is the project's own
    await p.fill("#new-title", "a core draft");
    await p.click("#project-web");
    rn.check("identity: another project's board starts fresh (no draft, no cursor)", await rn.until(async () => (await attr("#board", "data-project")) === "web" && (await ids()) === "13,14,15") && (await p.inputValue("#new-title").catch(() => "")) === "" && !(await p.$("#issues li.cursor")), `${await ids()} "${await p.inputValue("#new-title").catch(() => "?")}"`);
    rn.check("live: the event stream follows the project", await rn.until(async () => (await attr("#live", "data-project")) === "web"), await attr("#live", "data-project"));
    // one issue page, then another by history: each its own
    await p.evaluate(() => { history.pushState({}, "", "/issues/1"); dispatchEvent(new PopStateEvent("popstate")); });
    await is("#issue #title", "#1 login works");
    backend.hold("PATCH /api/issues/1");
    await p.fill("#rename-title", "renamed on #1");
    await p.click("#save");
    await held("PATCH /api/issues/1");
    await p.evaluate(() => { history.pushState({}, "", "/issues/2"); dispatchEvent(new PopStateEvent("popstate")); });
    await is("#issue #title", "#2 search fails");
    const form2 = await p.inputValue("#rename-title").catch(() => "?");
    backend.release("PATCH /api/issues/1");
    await p.waitForTimeout(300);
    rn.check("identity: a save still out stays with its issue; the next issue's page starts fresh", form2 === "search fails" && (await text("#issue #title")) === "#2 search fails" && (await text("#saves")) === "0 saved" && backend.issue(1).title === "renamed on #1" && backend.issue(2).title === "search fails", `form "${form2}" ${await text("#issue")} #1 ${backend.issue(1).title} #2 ${backend.issue(2).title}`);
    // a stale save
    await p.evaluate(() => history.back());
    await is("#issue #title", "#1 renamed on #1");
    backend.write(1, { title: "renamed elsewhere" });
    await p.fill("#rename-title", "mine");
    await p.click("#save");
    rn.check("conflict: a save against an old version is refused and the page shows the other user's", await rn.until(async () => /changed since you opened it/.test((await text("#issue-error")) ?? "") && (await text("#issue #title")) === "#1 renamed elsewhere") && backend.issue(1).title === "renamed elsewhere", await text("#issue"));
    await p.evaluate(() => { history.pushState({}, "", "/issues/999"); dispatchEvent(new PopStateEvent("popstate")); });
    rn.check("missing: a missing issue shows the server's message", await is("#issue-failure", "no issue 999"), await text("#issue"));
    // sign out
    await p.click("#logout");
    const anon = (await (await fetch(origin + "/")).text()).replace(/<!--.*?-->/g, "");
    rn.check("ssr: an anonymous render after alice's shows nobody's data", /Sign in to see your projects/.test(anon) && !/alice/.test(anon), anon.replace(/<script[\s\S]*?<\/script>/g, "").slice(0, 400));
    rn.check("logout: signed out on the login page, no stream left open", await rn.until(async () => !!(await p.$("#login")) && !!(await p.$("#login-link")) && backend.streams() === 0), `${await text("#app")} streams ${backend.streams()}`);
  },
};
