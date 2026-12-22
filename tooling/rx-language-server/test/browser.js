// rx-verify-browser (src/verify-browser.js) in Chromium: hosts that keep their declarations pass; leaky and misplaced
// hosts — a listener left on a MediaQueryList, an interval left running, a handler called during the call or inside a
// computation, a delivery after cleanup through a listener registered before the probe, a global added by an
// instantiation — are mismatches; a position the exercise never reached is not verified; a run without Chromium
// writes nothing and exits 2; a record counts only while its inputs hold, and a browser mismatch is never hidden.
// Needs Playwright's Chromium (from the repository's compiler/).   node test/browser.js
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const cwd = path.resolve(__dirname, "../.test/browser");
fs.rmSync(cwd, { recursive: true, force: true });
fs.mkdirSync(cwd, { recursive: true });
const file = n => path.join(cwd, n);
fs.symlinkSync(path.resolve(__dirname, "../../../ref/node_modules"), file("node_modules"), "dir");
const write = (name, text) => fs.writeFileSync(file(name), text);
const verify = (args, env = {}) => spawnSync(process.execPath, [path.resolve(__dirname, "../bin/verify-browser.js"), ...args, "lib.d.rx"], { cwd, encoding: "utf8", env: { ...process.env, ...env } });
const line = (out, name) => out.split("\n").filter(l => new RegExp(`:\\d+ \\w+ ${name}:`).test(l)).join("\n");

write("lib.d.rx", [
  "export pure fn reader(): object instantiates",
  "export pure fn leakyReader(): object instantiates",
  "export pure fn listen(update: handler (dark: boolean) => void): void instantiates",
  "export pure fn eager(update: handler (dark: boolean) => void): void instantiates",
  "export pure fn inMemo(update: handler (dark: boolean) => void): void instantiates",
  "export pure fn sticky(update: handler (key: string) => void): void instantiates",
  "export pure fn ticking(): ref number instantiates",
  "export pure fn global(): object instantiates",
  "export pure fn unreached(update: handler (dark: boolean) => void, other: handler () => void): void instantiates",
  "//@ for solid-js ^2.0.0",
  "",
].join("\n"));
write("lib.js", `
import { createMemo, createSignal, onCleanup } from "solid-js";
const query = () => window.matchMedia("(prefers-color-scheme: dark)");
export function reader() { const q = query(); return { dark: () => q.matches, listen(f) { const c = e => f(e.matches); q.addEventListener("change", c); return () => q.removeEventListener("change", c); } }; }
export function leakyReader() { const q = query(); return { dark: () => q.matches, listen(f) { q.addEventListener("change", e => f(e.matches)); return () => {}; } }; }
export function listen(update) { const q = query(), c = e => update(e.matches); q.addEventListener("change", c); onCleanup(() => q.removeEventListener("change", c)); }
export function eager(update) { const q = query(), c = e => update(e.matches); update(q.matches); q.addEventListener("change", c); onCleanup(() => q.removeEventListener("change", c)); }
export function inMemo(update) { const q = query(), [v, set] = createSignal(q.matches, { ownedWrite: true }); const c = e => set(e.matches); q.addEventListener("change", c); createMemo(() => update(v())); onCleanup(() => q.removeEventListener("change", c)); }
// registered at import, before any probe: only the late-delivery check can see it keep the callback
let held; window.addEventListener("keydown", e => held && held(e.key));
export function sticky(update) { held = update; }
export function ticking() { const [n, set] = createSignal(0, { ownedWrite: true }); setInterval(() => set(x => x + 1), 5); return n; }
export function global() { window.rxLeaked = 1; return {}; }
export function unreached(update, other) { listen(update); }
`);
const scheme = `const scheme = (h, v) => h.host("colorScheme", v).then(h.settle);`;
const readerProbe = `{
    async exercise(invoke, h) {
      await scheme(h, "light");
      const r = h.root(() => invoke()), got = [];
      const stop = r.listen(v => got.push(v));
      await scheme(h, "dark");
      h.assert(got.join() === "true", "saw " + got.join());
      stop();
    },
    late: [["colorScheme", "light"]],
  }`;
const handlerProbe = `{
    async exercise(invoke, h) {
      await scheme(h, "light");
      const got = [];
      h.root(stop => { invoke(v => got.push(v)); return stop; });
      await scheme(h, "dark");
      h.assert(got.includes(true), "saw " + got.join());
    },
    late: [["colorScheme", "light"]],
  }`;
write("lib.browser.mjs", `${scheme}
export const probes = {
  reader: ${readerProbe},
  leakyReader: ${readerProbe},
  listen: ${handlerProbe},
  eager: ${handlerProbe},
  inMemo: ${handlerProbe},
  sticky: {
    async exercise(invoke, h) {
      const got = [];
      h.root(stop => { invoke(k => got.push(k)); return stop; });
      await h.host("press", "a"); await h.settle();
      h.assert(got.join() === "a", "saw " + got.join());
    },
    late: [["press", "b"]],
  },
  ticking: { fields: true, async exercise(invoke, h) { const n = h.root(() => invoke()); await h.wait(30); h.assert(n() > 0, "never ticked"); } },
  global: { async exercise(invoke) { invoke(); } },
  unreached: ${handlerProbe},
};
`);

let r = verify([]);
const out = r.stdout + r.stderr;
assert.equal(r.status, 1, out);
assert.match(line(out, "reader"), /:1 ok reader: instantiated twice/);
assert.match(line(out, "reader"), /:1 ok reader: in Chromium, exercised; nothing left running after cleanup, no delivery on late events/);
assert.match(line(out, "leakyReader"), /fail leakyReader: listener MediaQueryList\(\(prefers-color-scheme: dark\)\) change survived cleanup/);
assert.match(line(out, "listen"), /ok listen: in Chromium, exercised; callbacks update delivered later, outside tracking/);
assert.match(line(out, "eager"), /fail eager: handler update called synchronously during the call \(MO-10g\)/);
assert.match(line(out, "inMemo"), /fail inMemo: .*handler update called inside tracking \(MO-10g\)/);
assert.match(line(out, "sticky"), /fail sticky: callback update called after cleanup/);
assert.match(line(out, "ticking"), /fail ticking: instantiates, but interval #\d+(, interval #\d+)? survived its owner \(09 MO-10a\)/);
assert.match(line(out, "global"), /fail global: instantiates, but it added the global\(s\) rxLeaked/);
assert.match(line(out, "unreached"), /unverified unreached: the browser exercise did not establish callback placement for other/);
assert.doesNotMatch(line(out, "unreached"), /fail/);
console.log("✓ passing hosts pass; leaky listener, interval, global, synchronous and tracked handlers, late delivery are mismatches; an unreached position is not verified");

// no Chromium: nothing recorded, exit 2
r = verify(["--record"], { PLAYWRIGHT_BROWSERS_PATH: file("no-browsers") });
assert.equal(r.status, 2, r.stdout + r.stderr);
assert.match(r.stderr, /not run: Chromium did not start/);
assert.ok(!fs.existsSync(file("lib.browser.verified.json")), "a run that did not start recorded something");
console.log("✓ without Chromium: not run, exit 2, no record");

// a record: verified rows count, mismatches are never hidden, and an input change makes it stale
r = verify(["--record"]);
assert.equal(r.status, 1, r.stdout + r.stderr);
const { auditRows } = require("../src/strict.js");
const by = () => Object.fromEntries(auditRows(file("lib.d.rx")).map(x => [x.name, x.status]));
let rows = by();
assert.equal(rows.reader, "verified");
assert.equal(rows.listen, "verified");
for (const n of ["leakyReader", "eager", "inMemo", "sticky", "ticking", "global"]) assert.equal(rows[n], "mismatch", n);
assert.notEqual(rows.unreached, "verified");
// A pin can admit several versions. The browser only exercised one of them.
const consumer = file("other/app.rx");
const peer = "other/node_modules/solid-js/package.json";
fs.mkdirSync(path.dirname(file(peer)), { recursive: true });
const current = require("../src/versions.js").installed("solid-js", cwd);
assert.ok(current);
const evidence = sites => auditRows(file("lib.d.rx"), sites).find(row => row.name === "reader");
write(peer, JSON.stringify({ version: current }));
assert.equal(evidence([file("app.rx"), consumer]).status, "verified");
write(peer, JSON.stringify({ version: current === "2.0.99" ? "2.0.98" : "2.0.99" }));
assert.equal(evidence([file("app.rx")]).status, "verified");
assert.notEqual(evidence([file("app.rx"), consumer]).status, "verified", "browser evidence crossed package versions");
assert.equal(evidence([consumer]).status, "stale");
assert.match(evidence([consumer]).reason, /package solid-js.*rx-verify-browser/);
console.log("✓ browser evidence follows the pinned version resolved by every consumer");
fs.appendFileSync(file("lib.js"), "\n// moved\n");
rows = by();
assert.notEqual(rows.reader, "verified", "a stale browser record still counted");
assert.notEqual(rows.leakyReader, "verified");
console.log("✓ the record: verified and mismatched rows as run; stale once the module changes");
// The host stays put. Its overlay gets a new signature through a type barrel.
write("lib.d.rx", "export pure fn reader(...) instantiates\n");
write("lib.d.ts", 'export { reader } from "./api"\n');
const types = "export declare function reader(): object\n";
write("api.d.ts", types);
write("lib.browser.mjs", `${scheme}\nexport const probes = { reader: ${readerProbe} };\n`);
r = verify(["--record"]);
assert.equal(r.status, 0, r.stdout + r.stderr);
assert.equal(evidence().status, "verified");
write("api.d.ts", "export declare function reader(query: () => string): object\n");
assert.equal(evidence().status, "stale");
assert.match(evidence().reason, /types.*rx-verify-browser/);
write("api.d.ts", types);
assert.equal(evidence().status, "verified");
fs.unlinkSync(file("lib.browser.mjs"));
assert.equal(evidence().status, "stale");
assert.match(evidence().reason, /browserProbe.*rx-verify-browser/);
console.log("✓ browser evidence expires when an overlay type changes or its probe disappears");
if (!process.env.KEEP) fs.rmSync(cwd, { recursive: true, force: true });
