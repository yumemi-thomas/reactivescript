#!/usr/bin/env node
// `rx-verify-browser [--record] <file.d.rx>...`: the browser lifecycle probes of src/verify-browser.js, in Chromium.
// Exit 0: every row ran and nothing was refuted; 1: a mismatch; 2: not run (no Chromium, no probe) — nothing recorded.
const path = require("node:path");
const vb = require("../src/verify-browser.js");
(async () => {
  const record = process.argv.includes("--record");
  const files = process.argv.slice(2).filter(a => a !== "--record");
  if (!files.length || files.some(f => f.startsWith("-") || !f.endsWith(".d.rx"))) { console.error("usage: rx-verify-browser [--record] <file.d.rx>..."); process.exit(2); }
  let fails = 0;
  for (const f of files) {
    const { results, version } = await vb.run(f, { log: process.env.RXV_DEBUG ? m => process.stderr.write(m + "\n") : undefined });
    for (const r of results) { if (r.status === "fail") fails++; process.stdout.write(`${path.relative(process.cwd(), f)}:${r.line} ${r.status} ${r.what}\n`); }
    if (record) process.stdout.write(`${path.relative(process.cwd(), vb.writeRecord(f, results, version))}: recorded (Chromium ${version})\n`);
  }
  process.exit(fails ? 1 : 0);
})().catch(err => {
  console.error("rx-verify-browser: " + (err instanceof vb.NotRun ? "not run: " : "") + err.message);
  process.exit(2);
});
