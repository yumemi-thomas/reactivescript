// Drives the desk in Chromium, against its own server: `node test.mjs [--prod]`.
import { createServer, build, preview } from "vite";
import { chromium } from "../../ref/node_modules/playwright/index.mjs";

const prod = process.argv.includes("--prod"), root = import.meta.dirname;
process.env.DESK_DELAY = "80";
if (prod) await build({ root, logLevel: "error", build: { outDir: process.env.DESK_OUT ?? "dist", emptyOutDir: true } });
const server = prod ? await preview({ root, preview: { port: 0 }, build: { outDir: process.env.DESK_OUT ?? "dist" }, logLevel: "error" }) : await (await createServer({ root, server: { port: 0 }, logLevel: "error" })).listen();
const base = `http://localhost:${server.httpServer.address().port}`;
const browser = await chromium.launch();
let failed = 0, problems = [];
const check = (name, ok, got) => { if (!ok) failed++; console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : ` — ${JSON.stringify(got)}`}`); };
const post = (path, body) => fetch(base + path, { method: "POST", body: JSON.stringify(body) });
const log = async () => (await fetch(base + "/api/_log")).json();
// Not this app's to fix: the router's own components warn at start, and a search that asks on every letter is what the
// page is meant to do (late answers are dropped).
const known = /RUN_WITH_ANCESTOR_OWNER|ABANDONED_FLIGHTS/;
const open = async path => {
  const page = await (await browser.newContext()).newPage();
  page.setDefaultTimeout(1500);
  page.on("pageerror", e => problems.push("pageerror " + e.message)); page.on("console", m => { if (["error", "warning"].includes(m.type()) && !/503|422|404/.test(m.text()) && !known.test(m.text())) problems.push(m.text()); });
  await page.goto(base + path);
  if (!await until(async () => await page.locator("nav").count() === 1)) throw Error("the page does not start: " + problems.join(" | ").slice(0, 600));
  return page;
};
const until = async f => { for (let i = 0; i < 80; i++) { if (await f().catch(() => false)) return true; await new Promise(r => setTimeout(r, 25)); } return false; };
const text = (page, s) => page.locator(s).first().innerText();
const rows = page => page.locator("tbody tr").count();
let stopped = false;
const step = async (name, f) => { if (stopped) return; problems = []; try { await f(); } catch (e) { stopped = /does not start/.test(e.message); check(name, false, e.message.split("\n").slice(0, 3).join(" ")); } if (problems.length) check(`${name}: a quiet console`, false, problems.slice(0, 3).map(p => p.slice(0, 400))); };

await step("the list", async () => {
  const page = await open("/");
  check("the list loads a page of ten", await until(async () => await rows(page) === 10), await rows(page));
  check("the pager knows how many", await text(page, "#page") === "1 of 3", await text(page, "#page"));
  await log(); await page.click("#next");
  check("the next page is in the URL and on screen", await until(async () => page.url().includes("page=2") && (await text(page, "#page")) === "2 of 3"), page.url());
  check("it asks for the page once", (await log()).filter(l => l.includes("tickets?")).length === 1);
  await page.goBack();
  check("Back goes to page one", await until(async () => await text(page, "#page") === "1 of 3"), await text(page, "#page"));
  await page.locator("#q").pressSequentially("printer", { delay: 15 });
  check("typing keeps every letter", await page.inputValue("#q") === "printer", await page.inputValue("#q"));
  check("the search narrows the list", await until(async () => await rows(page) === 4), await rows(page));
  check("and is in the URL", page.url().includes("q=printer"), page.url());
  await page.fill("#q", "zzz");
  check("no match says so", await until(async () => /No ticket/.test(await text(page, ".list"))), await text(page, ".list"));
});
await step("a status in the list", async () => {
  const page = await open("/"); await until(async () => await rows(page) === 10);
  const s = page.getByLabel("Status of 1", { exact: true }), before = await text(page, "#summary");
  await s.selectOption("waiting");
  check("the change shows at once", await s.inputValue() === "waiting", await s.inputValue());
  check("the summary follows the server", await until(async () => await text(page, "#summary") !== before), before);
  await post("/api/_fail", { match: "PATCH /api/tickets/1" });
  await s.selectOption("closed");
  check("a refusal puts it back and says so", await until(async () => await s.inputValue() === "waiting" && /#1 not changed/.test(await text(page, ".notices"))), [await s.inputValue(), await text(page, ".notices")]);
});
await step("closing several", async () => {
  const page = await open("/"); await until(async () => await rows(page) === 10);
  await page.getByLabel("Pick 1", { exact: true }).check(); await page.getByLabel("Pick 2", { exact: true }).check();
  check("the button counts them", await text(page, "#close") === "Close 2 picked", await text(page, "#close"));
  await page.click("#close");
  check("both close and the picks clear", await until(async () => await page.getByLabel("Status of 1", { exact: true }).inputValue() === "closed" && await text(page, "#close") === "Close 0 picked"), await text(page, "#close"));
});
await step("the list, when the server fails", async () => {
  await post("/api/_fail", { match: "GET /api/tickets?" });
  const page = await open("/");
  check("the failure shows", await until(async () => /not answering/.test(await text(page, "[role=alert]"))));
  await page.click("[role=alert] button");
  check("Try again loads it", await until(async () => await rows(page) === 10), await rows(page));
});
await step("a ticket", async () => {
  const page = await open("/"); await until(async () => await rows(page) === 10);
  await page.getByRole("link", { name: "Cannot reset my password (2)" }).click();
  check("the link opens it", await until(async () => /password \(2\)/.test(await text(page, "h1"))), page.url());
  check("its comments load", await until(async () => await page.locator(".comments li").count() === 1));
  await page.click("#edit"); check("the editor has the title", await page.inputValue("#title") === "Cannot reset my password (2)");
  await page.fill("#title", "Password reset"); await page.keyboard.press("Enter");
  check("the new title shows at once", await until(async () => /Password reset/.test(await text(page, "h1"))), await text(page, "article"));
  check("and is saved", await until(async () => /Saved/.test(await text(page, ".notices"))));
  await page.fill("#comment", "Works now"); await page.click("#send");
  check("the comment shows and the box clears", await until(async () => await page.locator(".comments li").count() === 2 && await page.inputValue("#comment") === ""));
  check("then it is the server's", await until(async () => await page.locator(".comments li.sending").count() === 0));
  await post("/api/_fail", { match: "POST /api/tickets/2/comments" });
  await page.fill("#comment", "Lost?"); await page.click("#send");
  check("a refused comment comes back to the box", await until(async () => await page.inputValue("#comment") === "Lost?" && await page.locator(".comments li").count() === 2), [await page.inputValue("#comment"), await page.locator(".comments li").count()]);
});
await step("two edits, the first one slow", async () => {
  const page = await open("/tickets/5"); await until(async () => await page.locator("#status").count() === 1);
  await post("/api/_delay", { match: "PATCH /api/tickets/5", ms: 400 });
  await page.selectOption("#status", "closed");
  await post("/api/_delay", { match: "PATCH /api/tickets/5", ms: 0 });
  await new Promise(r => setTimeout(r, 30)); await page.selectOption("#assignee", "chi");
  await new Promise(r => setTimeout(r, 900));
  check("both stay", await page.inputValue("#status") === "closed" && await page.inputValue("#assignee") === "chi", [await page.inputValue("#status"), await page.inputValue("#assignee")]);
});
await step("another ticket", async () => {
  const page = await open("/tickets/3"); await until(async () => /\(3\)/.test(await text(page, "h1")));
  await page.fill("#comment", "half a thought");
  await page.evaluate(() => { history.pushState(null, "", "/tickets/4"); dispatchEvent(new PopStateEvent("popstate")); });
  check("the next ticket shows", await until(async () => /\(4\)/.test(await text(page, "h1"))), await text(page, "h1"));
  check("with an empty comment box", await until(async () => await page.inputValue("#comment") === ""), await page.inputValue("#comment"));
  const gone = await open("/tickets/999");
  check("a missing ticket says so", await until(async () => /There is no ticket 999/.test(await text(gone, "article"))), await text(gone, "article"));
});
await step("deleting", async () => {
  const page = await open("/tickets/6"); await until(async () => await page.locator("#delete").count() === 1);
  await page.click("#delete"); await post("/api/_fail", { match: "DELETE" }); await page.click("#yes");
  check("a refusal keeps the ticket", await until(async () => /Not deleted/.test(await text(page, ".notices")) && await page.locator("#delete").count() === 1), await text(page, "article"));
  await page.click("#delete"); await page.click("#yes");
  check("the button says it is working", await until(async () => /Deleting/.test(await text(page, "#yes"))));
  check("then the list opens without it", await until(async () => new URL(page.url()).pathname === "/" && await rows(page) === 10 && !/#6/.test(await text(page, "tbody"))), page.url());
  check("and a notice says so", /Deleted #6/.test(await text(page, ".notices")), await text(page, ".notices"));
});
await step("a new ticket", async () => {
  const page = await open("/"); await until(async () => await rows(page) === 10); await page.keyboard.press("n");
  check("n opens the form", await until(async () => await page.locator("form.new").count() === 1), page.url());
  check("nothing is wrong yet", await page.locator("#problem").count() === 0);
  await page.click("#create"); check("an empty title is refused", await until(async () => /required/.test(await text(page, "#problem"))));
  await page.fill("#title", "Badge refused at the gate (5)"); await page.click("#create");
  check("the server's refusal shows by the field", await until(async () => /There is a ticket/.test(await text(page, "#problem"))));
  await page.fill("#title", "New chair"); await page.selectOption("#assignee", "ben"); await page.click("#create");
  check("the new ticket opens", await until(async () => /New chair/.test(await text(page, "h1"))), page.url());
});
await step("settings", async () => {
  const page = await open("/settings");
  await page.selectOption("#size", "5"); await page.check("#dark"); await page.locator("#name").pressSequentially("Dee");
  check("the theme follows", await page.evaluate(() => document.documentElement.dataset.theme) === "dark");
  await page.click("nav a >> nth=0");
  check("the list has five rows", await until(async () => await rows(page) === 5), await rows(page));
  await page.reload();
  check("and still after a reload", await until(async () => await rows(page) === 5 && await page.evaluate(() => document.documentElement.dataset.theme) === "dark"), await rows(page));
});
await step("notices leave", async () => {
  const page = await open("/tickets/7"); await until(async () => await page.locator("#status").count() === 1);
  await page.selectOption("#status", "waiting"); await until(async () => await page.locator(".notices li").count() === 1);
  await new Promise(r => setTimeout(r, 4300)); check("after four seconds", await page.locator(".notices li").count() === 0, await page.locator(".notices li").count());
});
await browser.close(); await (server.close?.() ?? server.httpServer.close());
console.log(failed ? `${failed} failed` : "all pass"); process.exit(failed ? 1 : 0);
