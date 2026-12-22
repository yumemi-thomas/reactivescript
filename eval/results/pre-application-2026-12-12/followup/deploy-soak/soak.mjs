// A production smoke and soak of the built TanStack Start example (examples/start: .rx components in Solid 2 file
// routes). It does not deploy anywhere: it serves the production build on this machine, as examples/start/serve.mjs
// does, and measures what the audit lists as unmeasured (README "Tooling and deployment"): concurrent server load,
// latency, long-lived server memory, aborted requests, and long-lived client memory over many client navigations.
//
// Build first: `node compiler/test/start.mjs` (it installs and builds compiler/test/.out/start).
// Usage: node eval/results/pre-application-2026-12-12/followup/deploy-soak/soak.mjs [--rounds 5] [--per-round 2000]
//        [--concurrency 32] [--navigations 300]
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../../../..");
const ws = path.join(repo, "compiler/test/.out/start");
if (!existsSync(path.join(ws, "dist/server/server.js"))) { console.error("no build: run node compiler/test/start.mjs first"); process.exit(2); }
const arg = (name, d) => { const i = process.argv.indexOf("--" + name); return i > 0 ? Number(process.argv[i + 1]) : d; };
const ROUNDS = arg("rounds", 5), PER_ROUND = arg("per-round", 2000), CONCURRENCY = arg("concurrency", 32), NAVIGATIONS = arg("navigations", 300);

let pass = 0, fail = 0;
const check = (name, ok, got) => { ok ? pass++ : fail++; console.log(`${ok ? "  ✓" : "  ✗"} ${name}${ok ? "" : `\n      ${JSON.stringify(got).slice(0, 600)}`}`); };

const server = spawn(process.execPath, ["--expose-gc", path.join(here, "server.mjs")], { cwd: ws, env: { ...process.env, PORT: "0", NODE_ENV: "production" }, stdio: ["ignore", "pipe", "inherit"] });
const port = await new Promise((resolve, reject) => { server.stdout.on("data", d => { const m = /listening (\d+)/.exec(String(d)); if (m) resolve(Number(m[1])); }); server.on("exit", c => reject(new Error(`server exited ${c}`))); });
const base = `http://127.0.0.1:${port}`;
const mem = async () => (await fetch(base + "/__soak/memory")).json();
const MB = n => Math.round(n / 1048576 * 10) / 10;

// what each URL must render on the server (the same strings compiler/test/start.mjs checks)
const pages = [["/", "People"], ["/people/1", "Ann"], ["/people/2", "Bo"], ["/people/9", "no person 9"]];
const quantile = (xs, q) => xs[Math.min(xs.length - 1, Math.floor(q * xs.length))];

async function round(n) {
  const lat = [], errors = [];
  let next = 0;
  const t0 = performance.now();
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    while (next < n) {
      const [url, want] = pages[next++ % pages.length];
      const s = performance.now();
      try {
        const r = await fetch(base + url);
        const body = await r.text();
        lat.push(performance.now() - s);
        if (r.status !== 200 && !(url === "/people/9" && r.status === 404)) errors.push(`${url}: ${r.status}`);
        else if (!body.includes(want)) errors.push(`${url}: missing ${want}`);
      } catch (e) { errors.push(`${url}: ${e.message}`); }
    }
  }));
  const secs = (performance.now() - t0) / 1000;
  lat.sort((a, b) => a - b);
  return { requests: n, rps: Math.round(n / secs), p50: +quantile(lat, 0.5).toFixed(1), p95: +quantile(lat, 0.95).toFixed(1), p99: +quantile(lat, 0.99).toFixed(1), max: +lat.at(-1).toFixed(1), errors };
}

console.log(`server: production build, ${ws}`);
await round(200);   // warm up
const start = await mem();
console.log(`server memory after warm-up: heap ${MB(start.heapUsed)} MB, rss ${MB(start.rss)} MB`);
const rounds = [];
for (let i = 1; i <= ROUNDS; i++) {
  const r = await round(PER_ROUND);
  const m = await mem();
  rounds.push({ ...r, heapMB: MB(m.heapUsed), rssMB: MB(m.rss) });
  console.log(`round ${i}: ${r.requests} requests at ${CONCURRENCY} concurrent, ${r.rps} req/s, p50 ${r.p50} ms, p95 ${r.p95} ms, p99 ${r.p99} ms, max ${r.max} ms, errors ${r.errors.length}; heap ${MB(m.heapUsed)} MB, rss ${MB(m.rss)} MB`);
}
check(`${ROUNDS * PER_ROUND} concurrent server renders, every page rendered with its .rx content, no errors`, rounds.every(r => !r.errors.length), rounds.flatMap(r => r.errors).slice(0, 10));
// The heap after a full GC, between the second round and the last: a leak per request would grow it with the
// request count. 8 MB is far above the noise seen here and far below what ~2,000 leaked page renders per round take.
const growth = rounds.at(-1).heapMB - rounds[Math.min(1, rounds.length - 1)].heapMB;
check(`server heap after GC is flat across rounds (${rounds.map(r => r.heapMB).join(" → ")} MB; growth ${growth.toFixed(1)} MB < 8 MB)`, growth < 8, rounds.map(r => r.heapMB));

// Aborted requests: a client that goes away after the headers. The server must keep serving and not hold memory.
{
  const before = await mem();
  let aborted = 0;
  await Promise.all(Array.from({ length: 400 }, async (_, i) => {
    const c = new AbortController();
    try { const r = await fetch(base + pages[i % pages.length][0], { signal: c.signal }); c.abort(); await r.text().catch(() => {}); aborted++; } catch { aborted++; }
  }));
  const ok = (await (await fetch(base + "/people/1")).text()).includes("Ann");
  const after = await mem();
  check(`400 requests aborted after their headers: the server still answers, heap ${MB(before.heapUsed)} → ${MB(after.heapUsed)} MB`, ok && aborted === 400 && after.heapUsed - before.heapUsed < 8 * 1048576, { ok, aborted, before: MB(before.heapUsed), after: MB(after.heapUsed) });
}

// The client: one document, many client navigations between .rx-backed routes. The JS heap after a forced GC and
// the DOM node and listener counts must not grow with the number of navigations.
{
  const { chromium } = createRequire(path.join(repo, "ref/package.json"))("playwright");
  const browser = await chromium.launch();
  const page = await browser.newPage();
  const problems = [];
  page.on("console", m => { if (["error", "warning"].includes(m.type())) problems.push(m.text().slice(0, 200)); });
  page.on("pageerror", e => problems.push(String(e).slice(0, 200)));
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  const text = async () => (await page.textContent("#app")).replace(/\s+/g, " ").trim();
  const until = async ok => { for (let i = 0; i < 100; i++) { if (await ok()) return true; await page.waitForTimeout(20); } return false; };
  const sample = async () => {
    await cdp.send("HeapProfiler.collectGarbage");
    const { usedSize } = await cdp.send("Runtime.getHeapUsage");
    const { metrics } = await cdp.send("Performance.getMetrics");
    const get = k => metrics.find(m => m.name === k)?.value;
    return { heapMB: MB(usedSize), nodes: get("Nodes"), listeners: get("JSEventListeners") };
  };
  const t0 = performance.now();
  await page.goto(base + "/people/2");
  check("the production page hydrates", await until(async () => (await text()).includes("Bodesigner")), await text());
  await page.click("button.counter");
  const steps = [["Ann", "Annengineer"], ["Nobody", "no person 9"], ["Bo", "Bodesigner"], ["Home", "People"]];
  const samples = [];
  let wrong = null;
  for (let i = 0; i < NAVIGATIONS && !wrong; i++) {
    const [link, want] = steps[i % steps.length];
    await page.click(`nav >> text=${link}`);
    if (!await until(async () => (await text()).includes(want))) wrong = { i, link, got: await text() };
    if ((i + 1) % 50 === 0 || i === 3) samples.push({ navigations: i + 1, ...await sample() });
  }
  const secs = ((performance.now() - t0) / 1000).toFixed(1);
  for (const s of samples) console.log(`client after ${s.navigations} navigations: heap ${s.heapMB} MB, ${s.nodes} DOM nodes, ${s.listeners} listeners`);
  check(`${NAVIGATIONS} client navigations between .rx routes in one document (${secs} s), each showing its page`, !wrong, wrong);
  await page.click("nav >> text=Home");
  check(".rx module state survives every navigation", await until(async () => (await text()).includes("clicks: 1")), await text());
  const first = samples[1] ?? samples[0], last = samples.at(-1);
  check(`client heap after GC is flat (${first.heapMB} MB at ${first.navigations} → ${last.heapMB} MB at ${last.navigations} navigations; < 2 MB growth)`, last.heapMB - first.heapMB < 2, samples);
  check(`DOM nodes and listeners do not grow with navigations (${first.nodes}/${first.listeners} → ${last.nodes}/${last.listeners})`, last.nodes <= first.nodes * 1.1 + 20 && last.listeners <= first.listeners * 1.1 + 5, samples);
  check("no console errors or warnings", problems.length === 0, problems);
  await browser.close();
}
server.kill();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
