// Drives the inbox in Chromium: `node test.mjs [--prod]`. The page is rendered on the server; the Vite plugin serves
// it and its server functions.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { execFileSync, spawn } from "node:child_process";
import { createServer } from "vite";
import { chromium } from "../../ref/node_modules/playwright/index.mjs";

const prod = process.argv.includes("--prod"), root = import.meta.dirname;
let base, stop;
if (prod) {
  execFileSync("npm", ["run", "-s", "build"], { cwd: root, stdio: ["ignore", "ignore", "inherit"] });
  const server = spawn(process.execPath, ["dist/server/node.js"], { cwd: root, env: { ...process.env, PORT: "0" }, stdio: ["ignore", "pipe", "inherit"] });
  base = await new Promise((done, no) => { server.stdout.on("data", d => { const m = /http:\/\/\S+/.exec(d); if (m) done(m[0]); }); server.on("exit", c => no(Error("the server stopped: " + c))); });
  stop = () => server.kill();
} else {
  const server = await (await createServer({ root, server: { port: 0 }, logLevel: "error" })).listen();
  base = `http://localhost:${server.httpServer.address().port}`; stop = () => server.close();
}
const browser = await chromium.launch();
let failed = 0; const problems = [], calls = [];
const check = (name, ok, got) => { if (!ok) failed++; console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : ` — ${JSON.stringify(got)}`}`); };
const until = async f => { for (let i = 0; i < 160; i++) { if (await f().catch(() => false)) return true; await new Promise(r => setTimeout(r, 25)); } return false; };
const page = await browser.newPage(); page.setDefaultTimeout(4000);
page.on("pageerror", e => problems.push(e.message)); page.on("console", m => { if (["error", "warning"].includes(m.type()) && !/500/.test(m.text())) problems.push(m.text()); });
page.on("request", r => { if (r.method() === "POST") calls.push(/sf\$(\w+)-/.exec(decodeURIComponent(r.url()))?.[1]); });
const text = s => page.locator(s).first().innerText(), rows = () => page.locator("#rows li").count();
const messages = () => page.locator("#messages li").allInnerTexts();
try {
  const html = await (await fetch(base + "/")).text();
  check("the page comes with its list", html.includes("Question 1"), html.slice(0, 400));
  await page.goto(base + "/");
  check("the list comes from the server", await until(async () => await rows() === 12), problems);
  check("so does the count", await until(async () => await text("#count") === "8"), await text("#count"));
  check("and the browser asked for nothing again", calls.length === 0, calls);
  await page.click("nav #open"); check("a filter is a new question", await until(async () => await rows() === 8), await rows());
  await page.locator("#rows button").first().click(); check("a thread", await until(async () => (await messages()).join() === "Hello 2"));
  await page.fill("#draft", "hi there"); await page.click("#send");
  check("a reply shows before the server has it", (await messages()).length === 2 && await page.inputValue("#draft") === "", await messages());
  check("then the list counts it", await until(async () => /2$/.test((await text("#rows li")).trim())), await text("#rows li"));
  await page.fill("#draft", " "); await page.click("#send");
  check("a refusal is the server's own words", await until(async () => await text("#failure") === "write something first"), await text("#failure"));
  check("and the guess is gone", (await messages()).length === 2, await messages());
  await page.selectOption("#who", "cy"); check("an assignee, in the list too", await until(async () => /cy/.test(await text("#rows li"))), await text("#rows li"));
  await page.click("#close");
  check("closed: the thread, the list and the count agree", await until(async () => await text("#state") === "closed" && await rows() === 7 && await text("#count") === "7"), [await text("#state"), await rows(), await text("#count")]);
  await page.fill("#draft", "one more"); await page.click("#send");
  check("a failure of the database's own class, caught by its class", await until(async () => await text("#failure") === "bo closed this thread"), await text("#failure"));
  check("a quiet console", problems.length === 0, problems);
  check("the database was asked by name", ["threads", "openCount", "thread", "reply", "assign", "setStatus"].every(n => calls.includes(n)), calls);
} catch (e) { check("the run", false, e.message.slice(0, 600)); }
if (prod) {
  const holds = dir => readdirSync(path.join(root, "dist", dir), { recursive: true }).filter(f => /\.(js|html)$/.test(f)).some(f => readFileSync(path.join(root, "dist", dir, f), "utf8").includes("Question "));
  check("the database is in the server's files and not in the page's", holds("server") && !holds("client"));
}
await browser.close(); await stop();
process.exit(failed ? 1 : 0);
