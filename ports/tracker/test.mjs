// The tracker app's end-to-end test. The three tracker packages and the ports are installed as an app installs them
// (dist and package.json copied into node_modules), app/ is compiled for the DOM and for SSR, and the backend
// (server/backend.mjs, a real HTTP server) serves both the API and the page. The shared check (ports/hydration-check.mjs)
// renders the board at /projects/core for a signed-in admin with the session cookie, hydrates it in Chromium and mounts
// it fresh (development and production): markers adopted and live, nothing reported, disposal and remount clean.
// The probes then use the app as a person would, with the backend holding and releasing replies to force the
// interleavings that matter: pagination, filters and search (a stale reply arriving last), optimistic status changes
// (accepted and declined), reordering by drag and by keyboard, a create with validation, a live update from another
// user, the issue page (rename, not found), sign-out, a refused sign-in and sign-in. Server renders check what a
// viewer and an anonymous visitor get. Rejected variants check what the compiler refuses in such an app; a negative
// control (one-sided allocation) must be caught.
// Usage: node test.mjs   (after `node build.mjs`; the ports built first)
import "../fresh.mjs";
import assert from "node:assert/strict";
import { cpSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createApp, generateHydrationScript } from "@reactivescript/runtime";
import { chromium } from "playwright";
import { install, compileProgram, checkPage, serverRender } from "../hydration-check.mjs";
import { startBackend } from "./server/backend.mjs";

const { app } = createRequire(import.meta.url)("@reactivescript/compiler");
const here = fileURLToPath(new URL(".", import.meta.url));
const ports = join(here, "..");
const cache = join(here, ".cache/test");
rmSync(cache, { recursive: true, force: true });

let failures = 0;
const check = (name, ok, detail) => {
  if (!ok) failures++;
  console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : "\n  " + String(detail).slice(0, 4000).replaceAll("\n", "\n  ")}`);
};

const packages = [
  ...["domain", "ui", "features"].map(n => ({ name: "@tracker/" + n, dir: join(here, "packages", n) })),
  ...["tanstack-solid-router", "tanstack-solid-query", "formisch"].map(n => ({ name: "@rx-ports/" + n, dir: join(ports, n), nested: true })),
  { name: "@rx-ports/solid-primitives", dir: join(ports, "solid-primitives") },
];
function project(name, edit) {
  const dir = join(cache, name);
  install(dir, packages);
  // the app's own dependencies: valibot (the forms' schemas, a peer of the features) and @tanstack/history (app/history.js)
  symlinkSync(join(ports, "formisch/node_modules/valibot"), join(dir, "node_modules/valibot"), "dir");
  symlinkSync(join(ports, "tanstack-solid-router/node_modules/@tanstack"), join(dir, "node_modules/@tanstack"), "dir");
  cpSync(join(here, "app"), join(dir, "src"), { recursive: true });
  edit?.(join(dir, "src"));
  return dir;
}

// the backend serves the API and, for any other path, the page last registered
let html = "";
const backend = await startBackend({ test: true, page: (_, res) => { res.writeHead(200, { "content-type": "text/html" }); res.end(html); } });
const { origin } = backend;
// the session each load starts with (the probes sign out, which ends it on the server)
let kept = null;
const at = path => (body, script) => {
  backend.reset();   // each load starts from the seed data, with no hold and an empty log
  if (kept) backend.bind(kept.sid, kept.name);
  html = `<!doctype html><html><head></head><body>${body}<script>${script.replaceAll("</script", "<\\/script")}</script></body></html>`;
  return origin + path;
};
const signIn = async name => {
  const res = await fetch(origin + "/api/login", { method: "POST", body: JSON.stringify({ name }) });
  const sid = res.headers.get("set-cookie").split(";")[0].split("=")[1];
  kept = { sid, name };
  return sid;
};
// a browser whose pages send the session cookie (each page in its own context, closed with it)
const session = (browser, sid) => ({
  async newPage() {
    const context = await browser.newContext();
    if (sid) await context.addCookies([{ name: "sid", value: sid, url: origin }]);
    const page = await context.newPage();
    const close = page.close.bind(page);
    page.close = async () => { await close(); await context.close(); };
    return page;
  },
});

const text = (p, sel) => p.evaluate(s => document.querySelector(s)?.textContent ?? null, sel);
const attr = (p, sel, name) => p.evaluate(([s, n]) => document.querySelector(s)?.getAttribute(n) ?? null, [sel, name]);
const rows = p => p.evaluate(() => [...document.querySelectorAll("#issues li")].map(li => li.dataset.id + ":" + li.querySelector("[data-status]")?.dataset.status + ":" + li.querySelector(".title")?.textContent).join("|"));
const ids = async p => (await rows(p)).split("|").map(r => r.split(":")[0]).join(",");
const until = async (p, what, ok, ms = 4000) => {
  for (let t = 0; t < ms; t += 25) { if (await ok()) return ""; await p.waitForTimeout(25); }
  return `${what} (at ${await p.evaluate(() => location.pathname + location.search)}; page: ${(await text(p, "main"))?.slice(0, 400)})`;
};
const is = (p, sel, value) => until(p, `${sel} is "${value}", was "%"`, async () => (await text(p, sel)) === value).then(async r => r.replace("%", await text(p, sel)));
const waitHeld = (p, match, n = 1) => until(p, `a request matching "${match}" is held`, async () => backend.waiting(match) >= n);

async function probes(p, o) {
  const problems = [];
  try { await steps(p, o, problems); } catch (e) {
    problems.push(`a probe threw: ${String(e.message).split("\n")[0]} (at ${await p.evaluate(() => location.pathname + location.search)}; page: ${(await text(p, "main"))?.slice(0, 400)})`);
  }
  return problems;
}

async function steps(p, { hydrate, step }, problems) {
  const fail = x => { if (x) problems.push(x); };
  if (step === "remount") {
    // the remount asks again (a fresh mount), and shows the board at the URL the probes left it on
    fail(await until(p, "remount: the board or the issue page renders", async () => !!(await p.$("#issues li, #issue #title, #login"))));
    return;
  }
  // first values, and what the mount asked: hydrating adopts the server's answers and asks nothing; a fresh mount asks
  // each question once
  fail(await is(p, "#who", "alice"));
  fail(await is(p, "#total", "12 issues"));
  fail(await is(p, "#page-of", "1 / 3"));
  if ((await ids(p)) !== "1,2,3,4,5") problems.push(`first page: ${await rows(p)}`);
  if (hydrate) {
    const adopted = await p.evaluate(() => window.__ul === document.getElementById("issues") && window.__who === document.getElementById("who"));
    if (!adopted) problems.push("the server's #issues and #who were not adopted");
  }
  const asked = backend.log.slice().sort();
  const want = hydrate ? [] : ["GET /api/me", "GET /api/projects/core/issues"];
  if (JSON.stringify(asked) !== JSON.stringify(want)) problems.push(`the mount asked ${JSON.stringify(asked)}, expected ${JSON.stringify(want)}`);
  backend.log.length = 0;

  // pagination and filters: the URL's search drives the page
  await p.click("#next");
  fail(await is(p, "#page-of", "2 / 3"));
  if ((await ids(p)) !== "6,7,8,9,10") problems.push(`page 2: ${await rows(p)}`);
  if (!(await p.evaluate(() => location.search)).includes("page=2")) problems.push(`page 2 is not in the URL: ${await p.evaluate(() => location.search)}`);
  await p.click("#filter-done");
  fail(await until(p, "the done filter", async () => (await attr(p, "#issues", "data-status")) === "done" && (await ids(p)) === "3,6,9,12"));
  fail(await is(p, "#page-of", "1 / 1"));
  await p.click("#filter-all");
  fail(await until(p, "all again", async () => (await ids(p)) === "1,2,3,4,5"));

  // search, latest wins: the reply for "ex" is held while "exp" is answered; the stale reply arrives last and is dropped
  const ex = /q=ex$/;
  backend.hold(ex);
  await p.fill("#search", "ex");
  await p.waitForTimeout(300);
  await p.fill("#search", "exp");
  fail(await until(p, "the search for exp", async () => (await attr(p, "#issues", "data-q")) === "exp" && (await ids(p)) === "3"));
  const stale = backend.release(ex);
  await p.waitForTimeout(200);
  if ((await attr(p, "#issues", "data-q")) !== "exp" || (await ids(p)) !== "3") problems.push(`after the stale reply (${stale} released): q=${await attr(p, "#issues", "data-q")} ${await rows(p)}`);
  if (!stale) problems.push("the search for ex was never held (the test did not force the interleaving)");
  await p.fill("#search", "");
  fail(await until(p, "the search cleared", async () => (await ids(p)) === "1,2,3,4,5"));
  // back and forward: the search box follows the URL, not only the typing
  await p.evaluate(() => history.back());
  fail(await until(p, "back to the search for exp", async () => (await attr(p, "#issues", "data-q")) === "exp" && (await ids(p)) === "3"));
  if ((await p.inputValue("#search")) !== "exp") problems.push(`after back, the search box shows "${await p.inputValue("#search")}", the URL's q is exp`);
  await p.evaluate(() => history.forward());
  fail(await until(p, "forward to no search", async () => (await ids(p)) === "1,2,3,4,5"));
  if ((await p.inputValue("#search")) !== "") problems.push(`after forward, the search box shows "${await p.inputValue("#search")}", the URL has no q`);

  // an optimistic status change, accepted: shown at once, kept after the server answers
  backend.hold("PATCH /api/issues/1");
  await p.click('li[data-id="1"] [data-status]');
  fail(await until(p, "the guess shows while the write is held", async () => (await attr(p, 'li[data-id="1"] [data-status]', "data-status")) === "doing"));
  fail(await waitHeld(p, "PATCH /api/issues/1"));
  backend.release("PATCH /api/issues/1");
  await p.waitForTimeout(300);
  if ((await attr(p, 'li[data-id="1"] [data-status]', "data-status")) !== "doing" || backend.issue(1).status !== "doing") problems.push(`after the accepted write: ${await rows(p)}, server ${backend.issue(1).status}`);
  // declined: the guess reverts and the message shows
  backend.hold("PATCH /api/issues/1");
  await p.click('li[data-id="1"] [data-status]');
  fail(await until(p, "the second guess", async () => (await attr(p, 'li[data-id="1"] [data-status]', "data-status")) === "done"));
  fail(await waitHeld(p, "PATCH /api/issues/1"));
  backend.release("PATCH /api/issues/1", { fail: true });
  fail(await until(p, "the declined write reverts with its message", async () =>
    (await attr(p, 'li[data-id="1"] [data-status]', "data-status")) === "doing" && (await text(p, "#board-error")) === "the server failed"));

  // reorder by drag: 3 dropped on 1 goes before it
  backend.hold("POST /api/issues/3/move");
  await p.dragAndDrop('li[data-id="3"]', 'li[data-id="1"]');
  fail(await until(p, "the dragged order shows at once", async () => (await ids(p)) === "3,1,2,4,5"));
  fail(await waitHeld(p, "POST /api/issues/3/move"));
  if (await text(p, "#board-error")) problems.push(`a new write did not clear the old message: ${await text(p, "#board-error")}`);
  // another card dragged while that move is still out: the one picked up now moves, not the one before. The server
  // declines it, so the order below is the first move's
  backend.hold("POST /api/issues/5/move");
  await p.dragAndDrop('li[data-id="5"]', 'li[data-id="4"]');
  fail(await until(p, "a second drag during the first move shows at once", async () => (await ids(p)) === "3,1,2,5,4"));
  fail(await waitHeld(p, "POST /api/issues/5/move"));
  backend.release("POST /api/issues/5/move", { fail: true });
  backend.release("POST /api/issues/3/move");
  fail(await is(p, "#board-error", "the server failed"));
  await p.waitForTimeout(300);
  if ((await ids(p)) !== "3,1,2,4,5") problems.push(`after the accepted move: ${await ids(p)}`);
  // reorder by keyboard: the cursor on the first row (a click on the row), then the second (j), then Alt+ArrowUp
  await p.evaluate(() => document.querySelector('#issues li[data-id="3"]').click());
  await p.click("#title");
  await p.keyboard.press("j");
  fail(await until(p, "the cursor on the second row", async () => (await attr(p, "#issues li.cursor", "data-id")) === "1"));
  await p.keyboard.press("Alt+ArrowUp");
  fail(await until(p, "the keyboard move", async () => (await ids(p)) === "1,3,2,4,5"));
  await p.waitForTimeout(300);
  const serverOrder = (await (await p.evaluate(() => fetch("/api/projects/core/issues").then(r => r.json()))).items).map(i => i.id).join(",");
  if (serverOrder !== "1,3,2,4,5") problems.push(`the server's order after both moves: ${serverOrder}`);

  // a live update: another user renames #4; the server's event re-asks the page
  backend.write(4, { title: "billing is fixed" });
  fail(await until(p, "the live update", async () => (await rows(p)).includes("4:open:billing is fixed")));

  // create: an empty title is refused by the form; a title shows at once as a placeholder, then as the server's row
  await p.click("#add");
  fail(await is(p, "#new-title-error", "a title is required"));
  backend.hold("POST /api/projects/core/issues");
  await p.fill("#new-title", "fresh issue");
  await p.click("#add");
  fail(await until(p, "the placeholder", async () => (await rows(p)).split("|")[0].endsWith(":open:fresh issue")));
  const placeholderLinked = await p.evaluate(() => !!document.querySelector("#issues li:first-child a"));
  if (placeholderLinked) problems.push("the placeholder links to a page the server does not have yet");
  fail(await waitHeld(p, "POST /api/projects/core/issues"));
  backend.release("POST /api/projects/core/issues");
  fail(await until(p, "the created row", async () => (await rows(p)).split("|")[0].endsWith(":open:fresh issue") && await p.evaluate(() => !!document.querySelector("#issues li:first-child a"))));
  fail(await is(p, "#total", "13 issues"));
  if ((await p.inputValue("#new-title")) !== "") problems.push(`the form was not reset: "${await p.inputValue("#new-title")}"`);
  // a create still out while the next title is typed: its end keeps the new typing
  backend.hold("POST /api/projects/core/issues");
  await p.fill("#new-title", "issue A");
  await p.click("#add");
  fail(await waitHeld(p, "POST /api/projects/core/issues"));
  await p.fill("#new-title", "issue B");
  backend.release("POST /api/projects/core/issues");
  fail(await until(p, "the created row A", async () => (await rows(p)).split("|")[0].endsWith(":open:issue A") && await p.evaluate(() => !!document.querySelector("#issues li:first-child a"))));
  await p.waitForTimeout(200);
  if ((await p.inputValue("#new-title")) !== "issue B") problems.push(`create A's end reset the typing of B: "${await p.inputValue("#new-title")}"`);
  await p.fill("#new-title", "");

  // the issue page: Enter on the cursor's row (#1) opens it; a rename shows at once and is saved
  await p.click("#title");
  await p.keyboard.press("Enter");
  fail(await is(p, "#issue #title", "#1 login fails"));
  backend.hold("PATCH /api/issues/1");
  await p.fill("#rename-title", "login works");
  await p.click("#save");
  fail(await is(p, "#issue #title", "#1 login works"));
  fail(await waitHeld(p, "PATCH /api/issues/1"));
  backend.release("PATCH /api/issues/1");
  fail(await is(p, "#saves", "1 saved"));
  if (backend.issue(1).title !== "login works") problems.push(`the server's title: ${backend.issue(1).title}`);
  await p.fill("#rename-title", "");
  await p.click("#save");
  fail(await is(p, "#rename-error", "a title is required"));
  // back to the board, which shows the rename
  await p.click("#back");
  fail(await until(p, "the board shows the rename", async () => (await rows(p)).includes("1:doing:login works")));

  // another project: the cursor, the form's draft and the live stream are the project's own
  await p.evaluate(() => document.querySelector('#issues li[data-id="2"]').click());
  fail(await until(p, "the cursor on #2", async () => (await attr(p, "#issues li.cursor", "data-id")) === "2"));
  await p.fill("#new-title", "a core draft");
  fail(await until(p, "core's live stream", async () => (await attr(p, "#live", "data-project")) === "core"));
  await p.click("#project-web");
  fail(await until(p, "the web board", async () => (await attr(p, "#board", "data-project")) === "web" && (await ids(p)) === "13,14,15"));
  if ((await p.inputValue("#new-title")) !== "") problems.push(`core's unsaved draft shows on web: "${await p.inputValue("#new-title")}"`);
  if (await p.$("#issues li.cursor")) problems.push(`core's cursor carried to web: ${await attr(p, "#issues li.cursor", "data-id")}`);
  fail(await until(p, "web's live stream", async () => (await attr(p, "#live", "data-project")) === "web"));
  await p.click("#title");
  await p.keyboard.press("Enter");
  await p.waitForTimeout(300);
  const afterEnter = await p.evaluate(() => location.pathname);
  if (afterEnter !== "/projects/web") problems.push(`Enter on web with no row chosen went to ${afterEnter} (core's cursor)`);
  await p.click("#project-core");
  fail(await until(p, "core again", async () => (await attr(p, "#board", "data-project")) === "core" && !!(await p.$("#issues li"))));
  if ((await p.inputValue("#new-title")) !== "") problems.push(`the draft of the last visit to core came back: "${await p.inputValue("#new-title")}"`);

  // one issue page, another issue by history: the form, the title and a save still out belong to their own issue
  await p.evaluate(() => { history.pushState({}, "", "/issues/1"); dispatchEvent(new PopStateEvent("popstate")); });
  fail(await is(p, "#issue #title", "#1 login works"));
  backend.hold("PATCH /api/issues/1");
  await p.fill("#rename-title", "renamed on #1");
  await p.click("#save");
  fail(await is(p, "#issue #title", "#1 renamed on #1"));
  fail(await waitHeld(p, "PATCH /api/issues/1"));
  await p.evaluate(() => { history.pushState({}, "", "/issues/2"); dispatchEvent(new PopStateEvent("popstate")); });
  fail(await is(p, "#issue #title", "#2 search fails"));
  if ((await p.inputValue("#rename-title")) !== "search fails") problems.push(`#2's rename form shows "${await p.inputValue("#rename-title")}"`);
  backend.release("PATCH /api/issues/1");
  await p.waitForTimeout(300);
  fail(await is(p, "#issue #title", "#2 search fails"));
  fail(await is(p, "#saves", "0 saved"));
  if (backend.issue(1).title !== "renamed on #1" || backend.issue(2).title !== "search fails") problems.push(`the save still out went astray: #1 "${backend.issue(1).title}", #2 "${backend.issue(2).title}"`);
  // saving #2 now saves #2
  await p.fill("#rename-title", "search works");
  await p.click("#save");
  fail(await is(p, "#saves", "1 saved"));
  if (backend.issue(2).title !== "search works" || backend.issue(1).title !== "renamed on #1") problems.push(`the save of #2: #1 "${backend.issue(1).title}", #2 "${backend.issue(2).title}"`);
  await p.evaluate(() => history.back());
  fail(await is(p, "#issue #title", "#1 renamed on #1"));
  if ((await p.inputValue("#rename-title")) !== "renamed on #1") problems.push(`back on #1, its form shows "${await p.inputValue("#rename-title")}"`);
  // a stale save: another user renames #1 after the page showed it; the save is refused and the page shows theirs
  backend.write(1, { title: "renamed elsewhere" });
  await p.fill("#rename-title", "mine");
  await p.click("#save");
  fail(await until(p, "the stale save refused", async () => /changed since you opened it/.test((await text(p, "#issue-error")) ?? "")));
  fail(await is(p, "#issue #title", "#1 renamed elsewhere"));
  if (backend.issue(1).title !== "renamed elsewhere") problems.push(`the stale save overwrote another user's rename: "${backend.issue(1).title}"`);
  // ids that are not positive safe integers name no issue, and nothing is asked
  backend.log.length = 0;
  for (const bad of ["0", "01", "1.5", "-1", "9007199254740993"]) {
    await p.evaluate(b => { history.pushState({}, "", "/issues/" + b); dispatchEvent(new PopStateEvent("popstate")); }, bad);
    fail(await is(p, "#issue-failure", "no such issue"));
  }
  const askedBad = backend.log.filter(l => l.startsWith("GET /api/issues/"));
  if (askedBad.length) problems.push(`invalid ids were sent: ${askedBad.join(", ")}`);
  // a missing issue
  await p.evaluate(() => { history.pushState({}, "", "/issues/999"); dispatchEvent(new PopStateEvent("popstate")); });
  fail(await is(p, "#issue-failure", "no issue 999"));

  // sign out, a refused sign-in, then sign in again
  await p.click("#logout");
  fail(await until(p, "signed out, on the login page", async () => !!(await p.$("#login")) && !!(await p.$("#login-link"))));
  fail(await until(p, "no event stream left open after sign-out", async () => backend.streams() === 0));
  const refused = backend.attempts.filter(a => !a.endsWith(" 200"));
  if (refused.length) problems.push(`event streams the server refused: ${refused.join(", ")}`);
  await p.click("#sign-in");
  fail(await is(p, "#name-error", "your name is required"));
  await p.fill("#name", "mallory");
  await p.click("#sign-in");
  fail(await is(p, "#login-error", "no such user"));
  await p.fill("#name", "alice");
  await p.click("#sign-in");
  fail(await until(p, "signed in, on the board", async () => (await text(p, "#who")) === "alice" && !!(await p.$("#issues li"))));
}

const browser = await chromium.launch();
try {
  const dir = project("app");
  const compiled = await compileProgram(app, join(dir, "src/app.rx"), dir);
  check("the tracker compiles against the installed packages (dom and ssr)", !compiled.error, compiled.error);
  if (!compiled.error) {
    const alice = await signIn("alice");
    const { html: page, problems } = await checkPage({
      browser: session(browser, alice), createApp, generateHydrationScript, dir, dom: compiled.dom, ssr: compiled.ssr, probes,
      url: origin + "/projects/core", headers: { cookie: "sid=" + alice }, serve: at("/projects/core"), settle: 200,
      prelude: 'window.__ul = document.getElementById("issues"); window.__who = document.getElementById("who");',
      // the browser logs each error status the probes ask for (a declined write's 500, the missing issue's 404, the
      // refused sign-in's 401); those lines are the network's, not the app's
      allow: [/^Failed to load resource: the server responded with a status of (401|404|409|500) /],
    });
    const shown = page.replace(/<!--[^]*?-->/g, "");
    check("server render for an admin: the shell, the user's projects, the first page with write controls", shown.includes(">alice<") &&
      shown.includes('id="project-web"') && shown.includes("12 issues") && shown.includes('draggable="true"') && shown.includes('id="new-issue"'), shown.slice(0, 1500));
    check("hydrated and fresh mounts (development and production): adopted, live, quiet; pages, filters, latest-wins search, optimistic writes (accepted and declined), drag and keyboard moves, live update, create, issue page, sign-out and sign-in", !problems.length, problems.join("\n"));

    // what others get from the server: a viewer (read only), a project the user is not in, and an anonymous visitor
    backend.reset();   // the seed data again (the probes created and changed issues)
    const carol = await signIn("carol");
    const viewer = await serverRender(createApp, compiled.ssr, { url: origin + "/projects/core", headers: { cookie: "sid=" + carol } });
    const v = viewer.html.replace(/<!--[^]*?-->/g, "");
    check("server render for a viewer: no write controls (badges disabled, no drag, no form)", !viewer.errors.length && v.includes("12 issues") &&
      v.includes('id="read-only"') && !v.includes('id="new-issue"') && !v.includes('draggable="true"') && /class="badge open"[^>]*disabled/.test(v), viewer.errors.join("\n") + v.slice(0, 1500));
    const outside = await serverRender(createApp, compiled.ssr, { url: origin + "/projects/web", headers: { cookie: "sid=" + carol } });
    check("server render of a project the user is not in: the board's failure, shown in place", !outside.errors.length && outside.html.includes("you are not in web"), outside.errors.join("\n") + outside.html.slice(0, 1500));
    const anonymous = await serverRender(createApp, compiled.ssr, { url: origin + "/projects/core" });
    const a = anonymous.html.replace(/<!--[^]*?-->/g, "");
    check("server render for an anonymous visitor: a sign-in link, the board's 'sign in first'", !anonymous.errors.length && a.includes('id="login-link"') && a.includes("sign in first"), anonymous.errors.join("\n") + a.slice(0, 1500));

    // live updates are for members only: an outsider and an anonymous visitor, hydrated and fresh in both builds, see
    // the board's failure and never ask for the project's event stream (the server would refuse it, 403)
    for (const [who, path, message] of [["carol", "/projects/web", "you are not in web"], [null, "/projects/core", "sign in first"]]) {
      const sid = who ? await signIn(who) : null;
      if (!who) kept = null;
      const { problems: quiet } = await checkPage({
        browser: session(browser, sid), createApp, generateHydrationScript, dir, dom: compiled.dom, ssr: compiled.ssr, settle: 200,
        url: origin + path, headers: sid ? { cookie: "sid=" + sid } : {}, serve: at(path),
        // the board's own question is refused (401 or 403): that line is the network's; a refused stream would show in
        // the backend's attempts
        allow: [/^Failed to load resource: the server responded with a status of (401|403) /],
        probes: async (p, { step }) => {
          const found = [];
          const r = await is(p, "#board-failure", message);
          if (r) found.push(r);
          await p.waitForTimeout(300);
          if (backend.attempts.length) found.push(`${step}: asked for event streams: ${backend.attempts.join(", ")}`);
          if (await p.$("#live")) found.push(`${step}: the live stream is mounted`);
          return found;
        },
      });
      check(`${who ?? "an anonymous visitor"} on ${path} (hydrated and fresh, both builds): the board's failure, no event stream asked`, !quiet.length, quiet.join("\n"));
    }
  }

  // the backend alone: who may write what, ids, move destinations, stale saves, sessions and streams
  {
    backend.reset();
    const sids = { alice: await signIn("alice"), bob: await signIn("bob"), carol: await signIn("carol") };
    kept = null;
    const api = async (who, method, path, body) => {
      const res = await fetch(origin + path, { method, headers: who ? { cookie: "sid=" + sids[who] } : {}, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: res.status, body: await res.json().catch(() => null) };
    };
    // the role matrix: alice admin of both, bob member of core and viewer of web, carol viewer of core and not in web
    const roles = { alice: { core: "admin", web: "admin" }, bob: { core: "member", web: "viewer" }, carol: { core: "viewer" }, anonymous: {} };
    const sample = { core: 2, web: 13 };
    const wrong = [];
    let n = 0;
    for (const who of Object.keys(roles)) for (const project of ["core", "web"]) {
      const role = roles[who][project];
      const want = who === "anonymous" ? 401 : !role ? 403 : role === "viewer" ? 403 : 200;
      const as = who === "anonymous" ? null : who;
      const id = sample[project];
      const created = await api(as, "POST", `/api/projects/${project}/issues`, { id: 500 + n++, title: `by ${who}` });
      const patched = await api(as, "PATCH", `/api/issues/${id}`, { status: "done" });
      const before = backend.issue(id).version;
      const movedTo = await api(as, "POST", `/api/issues/${id}/move`, { before: null });
      const got = [created.status === 201 ? 200 : created.status, patched.status, movedTo.status];
      if (got.some(g => g !== want)) wrong.push(`${who} in ${project}: create/patch/move ${got.join("/")}, expected ${want}`);
      if (want !== 200 && backend.issue(id).version !== before) wrong.push(`${who} in ${project}: a refused move changed the issue`);
      const read = await api(as, "GET", `/api/projects/${project}/issues`);
      const wantRead = who === "anonymous" ? 401 : role ? 200 : 403;
      if (read.status !== wantRead) wrong.push(`${who} in ${project}: read ${read.status}, expected ${wantRead}`);
    }
    check("backend: the role matrix for read, create, patch and move (admin, member, viewer, outsider, anonymous)", !wrong.length, wrong.join("\n"));

    const ids = [];
    for (const bad of ["0", "01", "-1", "1.5", "1e3", "9007199254740993", "abc", ""]) {
      for (const [method, suffix, body] of [["GET", "", undefined], ["PATCH", "", { status: "done" }], ["POST", "/move", { before: null }]]) {
        const r = await api("alice", method, `/api/issues/${bad}${suffix}`, body);
        if (r.status !== 404) ids.push(`${method} /api/issues/${bad}${suffix}: ${r.status}`);
      }
    }
    for (const bad of [0, -1, 1.5, "7", 2 ** 53, 1e300]) {
      const r = await api("alice", "POST", "/api/projects/core/issues", { id: bad, title: "bad id" });
      if (r.status !== 422) ids.push(`create with id ${JSON.stringify(bad)}: ${r.status}`);
    }
    const taken = await api("alice", "POST", "/api/projects/core/issues", { id: 1, title: "a taken id" });
    if (taken.status !== 201 || taken.body.id === 1) ids.push(`create with a taken id: ${taken.status} ${JSON.stringify(taken.body)}`);
    check("backend: issue ids are positive safe integers in paths and bodies (404 in a path, 422 in a body)", !ids.length, ids.join("\n"));

    const moves = [];
    const order = async () => (await api("alice", "GET", "/api/projects/core/issues")).body.items.map(i => i.id).join(",");
    const was = await order();
    for (const before of [999, 13, 3, "4", 0, -2, 2.5]) {
      const r = await api("alice", "POST", "/api/issues/3/move", { before });
      if (r.status !== 422) moves.push(`move #3 before ${JSON.stringify(before)}: ${r.status}`);
    }
    if ((await order()) !== was) moves.push(`a refused move changed the order: ${was} -> ${await order()}`);
    const ok = await api("alice", "POST", "/api/issues/3/move", { before: 1 });
    if (ok.status !== 200 || !("," + await order() + ",").includes(",3,1,")) moves.push(`move #3 before #1: ${ok.status} ${await order()}`);
    check("backend: a move goes before another issue of the same project or last; anything else is 422 and changes nothing", !moves.length, moves.join("\n"));

    const stale = [];
    const v = backend.issue(5).version;
    const fresh = await api("alice", "PATCH", "/api/issues/5", { title: "first", version: v });
    if (fresh.status !== 200) stale.push(`a save against the current version: ${fresh.status}`);
    const late = await api("bob", "PATCH", "/api/issues/5", { title: "second", version: v });
    if (late.status !== 409 || late.body.error !== "Conflict" || backend.issue(5).title !== "first") stale.push(`a save against an old version: ${late.status} ${JSON.stringify(late.body)}, title ${backend.issue(5).title}`);
    check("backend: a save against a version the issue has moved past is 409 Conflict and changes nothing", !stale.length, stale.join("\n"));

    // sessions and streams: signing out ends the session and its streams; a refused stream is never kept
    const life = [];
    const sessionsBefore = backend.sessions();
    const sid = await signIn("bob");
    kept = null;
    if (backend.sessions() !== sessionsBefore + 1) life.push(`sign-in made ${backend.sessions() - sessionsBefore} sessions`);
    const ctl = new AbortController();
    const stream = await fetch(origin + "/api/events?project=core", { headers: { cookie: "sid=" + sid }, signal: ctl.signal });
    const reader = stream.body.getReader();
    await reader.read();   // ": open"
    if (backend.streams() !== 1) life.push(`streams after one opened: ${backend.streams()}`);
    for (const [who, project] of [[null, "core"], ["carol", "web"]]) {
      const r = await fetch(origin + `/api/events?project=${project}`, { headers: who ? { cookie: "sid=" + sids[who] } : {} });
      await r.text();
      if (r.status !== 403) life.push(`${who ?? "anonymous"}'s stream of ${project}: ${r.status}`);
    }
    if (backend.streams() !== 1) life.push(`streams after refused ones: ${backend.streams()}`);
    await fetch(origin + "/api/logout", { method: "POST", headers: { cookie: "sid=" + sid } });
    const ended = await Promise.race([reader.read().then(r => r.done), new Promise(r => setTimeout(() => r("open"), 1000))]);
    if (ended !== true) life.push(`bob's stream after his sign-out: ${ended}`);
    ctl.abort();
    if (backend.sessions() !== sessionsBefore) life.push(`sessions after sign-out: ${backend.sessions()}, before ${sessionsBefore}`);
    if (backend.streams() !== 0) life.push(`streams after sign-out: ${backend.streams()}`);
    const after = await fetch(origin + "/api/me", { headers: { cookie: "sid=" + sid } });
    if (after.status !== 401) life.push(`the signed-out session still answers: ${after.status}`);
    // a backend for people keeps no request log
    const plain = await startBackend({});
    await fetch(plain.origin + "/api/me");
    if ("log" in plain) life.push("a backend started without `test` exposes a request log");
    await plain.close();
    check("backend: sign-out ends the session and its event streams; refused streams are not kept; no request log outside tests", !life.length, life.join("\n"));
  }

  // a page rendered beside QueryClientProvider, not under it, that asks Query for its client with `call`
  const outsideQuery = (s, call) => s
    .replace("  <QueryClientProvider client={client}>", "  <Outside />\n  <QueryClientProvider client={client}>")
    .replace('import { QueryClient, QueryClientProvider } from "@rx-ports/tanstack-solid-query"', 'import { QueryClient, QueryClientProvider, useQueryClient } from "@rx-ports/tanstack-solid-query"')
    .replace("export default component", `component Outside() {\n  own = makeClient(peek(QueryClient))\n  c = ${call}\n  <p>{c ? "client" : ""}</p>\n}\nexport default component`);

  // rejected variants: what the compiler refuses in such an app
  const rejects = [
    ["a page outside the router's provider", "CONTEXT_NOT_FOUND", s => s.replace("<RouterProvider router={router} />", "<RouterProvider router={router} />\n    <Board />")],
    ["the app's own root route component reading the session with no boundary", "UNHANDLED_FAILURE",
      s => s.replace("rootRoute = createRootRoute({ component: Shell, notFoundComponent: Missing })",
        'component Frame() {\n  me = useQuery(meQuery())\n  <p>{me.data?.name}</p>\n  <Shell />\n}\nrootRoute = createRootRoute({ component: Frame, notFoundComponent: Missing })')
        .replace('import { Shell, Home, Missing, Login, Board, IssuePage } from "@tracker/features"', 'import { Shell, Home, Missing, Login, Board, IssuePage, meQuery } from "@tracker/features"')
        .replace('import { QueryClient, QueryClientProvider } from "@rx-ports/tanstack-solid-query"', 'import { QueryClient, QueryClientProvider, useQuery } from "@rx-ports/tanstack-solid-query"')],
    // MO-12e: Query's hooks read the client's context only when given no client
    ["a page outside QueryClientProvider that passes no client", "CONTEXT_NOT_FOUND", s => outsideQuery(s, "useQueryClient()")],
    ["signing out while rendering (a command in markup)", "IO_IN_REACTIVE", s => s.replace('<Counter name="app" />', '<Counter name="app" />\n    <p>{logout()}</p>')
      .replace('import { pageHistory } from "./history.js"', 'import { pageHistory } from "./history.js"\nimport { logout } from "@tracker/domain/api"')],
  ];
  for (const [i, [what, code, edit]] of rejects.entries()) {
    const v = project(`reject-${i}-${code}`, src => {
      const file = join(src, "app.rx");
      const edited = edit(readFileSync(file, "utf8"));
      if (edited === readFileSync(file, "utf8")) throw new Error(`variant ${i} changed nothing`);
      writeFileSync(file, edited);
    });
    const out = JSON.parse(app(join(v, "src/app.rx"), "dom"));
    const codes = (out.diagnostics ?? []).map(d => d.code);
    check(`rejected: ${what} (${code})`, !out.modules && codes.includes(code), JSON.stringify(out.diagnostics ?? out).slice(0, 1500));
  }

  // MO-12e, its safe twin: the same page outside the provider, given its own client, reads no context and compiles
  {
    const v = project("accept-own-client", src => {
      const file = join(src, "app.rx");
      writeFileSync(file, outsideQuery(readFileSync(file, "utf8"), "useQueryClient(own)"));
    });
    const out = JSON.parse(app(join(v, "src/app.rx"), "dom"));
    check("accepted: a page outside QueryClientProvider that passes its own client (MO-12e)", !!out.modules, JSON.stringify(out.diagnostics ?? out).slice(0, 1500));
  }

  // With route-level remounting removed, only `key={…}` on the page (RG-2e), or the one-row region it stands for,
  // should keep a draft from following the user to another project or issue.
  for (const keyed of [null, "key", "region"]) {
    const name = keyed ?? "reused", page = (tag, id) => keyed === "key" ? `<${tag} key={${id}} />` : `{for i in [${id}] { <${tag} /> }}`;
    const dir = project("control-" + name, src => {
      const file = join(src, "app.rx");
      let main = readFileSync(file, "utf8")
        .replace("  remountDeps: (m: any) => m.params,\n", "")
        .replace(", remountDeps: (m: any) => m.params", "");
      assert(!main.includes("remountDeps"));
      if (keyed) {
        main = 'import { useParams } from "@rx-ports/tanstack-solid-router"\n' + main
          .replace("rootRoute = createRootRoute(", `component BoardPerProject() {
  params = useParams({ from: "/projects/$project" })
  ${page("Board", "params.project")}
}
component IssuePerId() {
  params = useParams({ from: "/issues/$id" })
  ${page("IssuePage", "params.id")}
}
rootRoute = createRootRoute(`)
          .replace("component: Board,", "component: BoardPerProject,")
          .replace("component: IssuePage })", "component: IssuePerId })");
      }
      writeFileSync(file, main);
    });
    const out = await compileProgram(app, join(dir, "src/app.rx"), dir);
    check(name + " identity control compiles", !out.error, out.error);
    if (out.error) continue;
    backend.reset();
    const alice = await signIn("alice");
    const { problems } = await checkPage({
      browser: session(browser, alice), createApp, generateHydrationScript, dir, dom: out.dom, ssr: out.ssr,
      modes: ["development", "production"],
      url: origin + "/projects/core", headers: { cookie: "sid=" + alice }, serve: at("/projects/core"), settle: 200,
      probes: async (p, { step }) => {
        if (step !== "mount") return [];
        const found = [];
        try {
          const board = () => until(p, "the core board", async () => !!(await p.$('#issues li[data-id="2"]')));
          const issue = id => p.evaluate(id => {
            history.pushState({}, "", "/issues/" + id);
            dispatchEvent(new PopStateEvent("popstate"));
          }, id);
          assert.equal(await board(), "");
          await p.evaluate(() => document.querySelector('#issues li[data-id="2"]').click());
          await p.fill("#new-title", "a core draft");
          await p.click("#project-web");
          assert.equal(await until(p, "the web board", async () => (await ids(p)) === "13,14,15"), "");
          if ((await p.inputValue("#new-title")) !== "") found.push("draft leaked");
          if (await p.$("#issues li.cursor")) found.push("cursor leaked");
          await p.goBack();
          assert.equal(await board(), "");
          if ((await p.inputValue("#new-title")) !== "") found.push("draft survived back");
          await issue(1);
          assert.equal(await is(p, "#issue #title", "#1 login fails"), "");
          await p.fill("#rename-title", "edited one");
          await issue(2);
          assert.equal(await is(p, "#issue #title", "#2 search fails"), "");
          if ((await p.inputValue("#rename-title")) !== "search fails") found.push("title leaked");
          await p.goBack();
          assert.equal(await is(p, "#issue #title", "#1 login fails"), "");
          if ((await p.inputValue("#rename-title")) !== "login fails") found.push("title survived back");
        } catch (e) { found.push(`a probe threw: ${String(e.message).split("\n")[0]}`); }
        return found;
      },
    });
    if (keyed) check(`${keyed === "key" ? "keyed pages" : "one-row regions"} reset drafts on project, issue and back navigation`, !problems.length, problems.join("\n"));
    else {
      const expected = ["draft leaked", "draft survived back", "title leaked", "title survived back"];
      check("unkeyed pages leak drafts in all four mounts", expected.every(msg => problems.filter(p => p.includes(msg)).length === 4)
        && problems.every(p => [...expected, "cursor leaked"].some(msg => p.includes(msg))), problems.join("\n"));
    }
  }

  // the negative control: one one-sided allocation in the app's root component must be caught when hydrating
  const control = project("control", src => {
    writeFileSync(join(src, "host.js"), 'import { createEffect } from "solid-js";\nimport { isServer } from "@solidjs/web";\n// deliberately one-sided: the browser makes an effect the server never makes\nexport function oneSided() { if (!isServer) createEffect(() => 0, () => {}); return 1; }\n');
    writeFileSync(join(src, "host.d.rx"), "export pure fn oneSided(): number instantiates\n");
    const main = readFileSync(join(src, "app.rx"), "utf8");
    writeFileSync(join(src, "app.rx"), main.replace('import { makeClient } from "./client.js"', 'import { makeClient } from "./client.js"\nimport { oneSided } from "./host.js"')
      .replace("  client = makeClient(peek(QueryClient))\n", "  shifted = oneSided()\n  client = makeClient(peek(QueryClient))\n"));
  });
  const shifted = await compileProgram(app, join(control, "src/app.rx"), control);
  check("the control compiles", !shifted.error, shifted.error);
  if (!shifted.error) {
    const alice = await signIn("alice");
    const { problems } = await checkPage({ browser: session(browser, alice), createApp, generateHydrationScript, dir: control, dom: shifted.dom, ssr: shifted.ssr,
      url: origin + "/projects/core", headers: { cookie: "sid=" + alice }, serve: at("/projects/core"), settle: 200 });
    const hydrated = problems.filter(p => / hydrated/.test(p)), fresh = problems.filter(p => / fresh/.test(p));
    check("control: the one-sided allocation is caught in both hydrated builds",
      ["development", "production"].every(m => hydrated.some(p => p.startsWith(m + ", hydrated") && /not adopted|dead|mount threw|key miss|mismatch/i.test(p))), problems.join("\n") || "no problem reported");
    check("control: fresh mounts of the same page pass", !fresh.length, fresh.join("\n"));
  }
} finally {
  await browser.close();
  await backend.close();
}
console.log(failures ? `tracker: ${failures} failed` : "tracker: all checks pass");
process.exit(failures ? 1 : 0);
