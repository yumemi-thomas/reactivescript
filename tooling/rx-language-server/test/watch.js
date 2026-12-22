// `rx-tsc --watch` (bin/tsc.js) on a copy of examples/shop: each rebuild reports what the one-shot run reports — the
// crate's diagnostics (a parse error, a checker error), TY-6 on a .d.rx — on the files as they are, and tsc's closing
// "Found N errors" counts them: a report appears on an edit, leaves on the fix, follows a module added, deleted, or no
// longer imported, and stays for a module TypeScript reused unchanged; TY-4b types follow their .d.rx — edited, created
// beside an untyped JS module, deleted, made again, renamed into place — each build compared with a one-shot run; a .d.rx
// only the checks read (own types, strict records, an installed package's dist/index.d.rx) re-runs the report. Same
// prerequisites as test/tsc.js (and compiler/target/release/rxc for the installed package).
//   node test/watch.js            VERBOSE=1 prints each build's output
const { spawn, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const repo = path.resolve(__dirname, "../../..");
const ws = path.join(__dirname, "../.test/watch");
fs.rmSync(ws, { recursive: true, force: true });
fs.mkdirSync(path.join(ws, "sub"), { recursive: true });
for (const f of fs.readdirSync(path.join(repo, "examples/shop"))) fs.copyFileSync(path.join(repo, "examples/shop", f), path.join(ws, f));
const nm = path.join(ws, "node_modules");
fs.mkdirSync(path.join(nm, "@reactivescript"), { recursive: true });
for (const f of fs.readdirSync(path.join(repo, "ref/node_modules")).filter(f => !f.startsWith("."))) fs.symlinkSync(path.join(repo, "ref/node_modules", f), path.join(nm, f), "dir");
fs.symlinkSync(path.join(repo, "runtime"), path.join(nm, "@reactivescript/runtime"), "dir");
const put = (f, t) => fs.writeFileSync(path.join(ws, f), t);
put("api.d.ts", [
  "export declare function checkout(items: { id: number; qty: number }[], coupon: string): Promise<{ id: number }>;",
  "export declare function fetchProducts(): Promise<{ id: number; name: string; price: number }[]>;",
  "export declare function validateCoupon(code: string): Promise<number>;",
  "",
].join("\n"));
put("lib.js", "export const twice = n => n * 2;\n");
put("lib.d.ts", "export declare function twice(n: number): number;\n");
const libDecl = "export pure fn twice(n: number): number\n";
put("lib.d.rx", libDecl);
put("sub/helper.rx", "export fn helper(n: number): number { n + 1 }\n");   // not in `include`: only an import reaches it
put("tsconfig.json", JSON.stringify({
  compilerOptions: { jsx: "preserve", jsxImportSource: "@solidjs/web", strict: true, noImplicitAny: false, target: "ES2022", module: "ESNext", moduleResolution: "Bundler", allowImportingTsExtensions: true, noEmit: true, skipLibCheck: true, lib: ["ES2022", "DOM"], types: [] },
  include: ["*.rx", "*.ts"],
}, null, 2));
const original = Object.fromEntries(["main.rx", "catalog.rx"].map(f => [f, fs.readFileSync(path.join(ws, f), "utf8")]));

let pass = 0, fail = 0;
function check(name, ok, got) {
  if (ok) pass++; else fail++;
  console.log(`${ok ? "  ✓" : "  ✗"} ${name}${!ok || process.env.VERBOSE ? `\n      ${JSON.stringify(got).slice(0, 3000)}` : ""}`);
}

let child, out = "", settle = 600;
const start = (cwd, env = {}) => {
  out = "";
  // a change no event told is told at the next shared check (RX_TSC_POLL_MS, 1000 by default), so a build's follow-up
  // (TypeScript's resolution after the report's) may come up to one interval after it: the output is settled once quiet
  // that long
  settle = Math.max(600, Number(env.RX_TSC_POLL_MS ?? process.env.RX_TSC_POLL_MS ?? 1000) + 400);
  const c = child = spawn(process.execPath, [path.join(__dirname, "../bin/tsc.js"), "--watch", "--preserveWatchOutput"], { cwd, env: { ...process.env, ...env } });
  // only this child's output: a killed one's last buffered build may still arrive after the next has started
  const take = d => { if (child === c) out += d; };
  c.stdout.on("data", take); c.stderr.on("data", take);
};
const END = /Found (\d+) errors?\. Watching for file changes\./g;
const builds = () => [...out.matchAll(END)].length;
const sleep = ms => new Promise(r => setTimeout(r, ms));
/** Make the edit, wait for tsc to end a build after it and for the output to settle; that last build's output. */
async function step(edit, wait = 60000) {
  const before = builds();
  edit?.();
  for (const t0 = Date.now(); builds() <= before && Date.now() - t0 < wait;) await sleep(100);
  for (let last = out.length; ; last = out.length) { await sleep(settle); if (out.length === last) break; }   // a second rebuild, if the edit made two
  const ends = [...out.matchAll(END)];
  if (ends.length <= before) return { text: out, count: null, errors: [], timedOut: true };
  const end = ends[ends.length - 1], prev = ends[ends.length - 2];
  const text = out.slice(prev ? prev.index + prev[0].length : 0, end.index + end[0].length);
  // every error the build printed: TypeScript's (`file(line,col): error TSn`, unpretty to a pipe) and ReactiveScript's
  // (`file:line:col - error CODE`)
  const errors = [...text.matchAll(/^(\S.*?)(?::\d+:\d+ -|\(\d+,\d+\):) error (\S+?):/gm)].map(m => `${m[1]} ${m[2]}`);
  return { text, count: Number(end[1]), errors };
}
/** tsc's closing count is every error the build reported, never "0 errors" beside a reported one. */
const counted = b => b.count === b.errors.length;

// (2026-12-15) src/watch-fallback.js, the check of what lost events should have told: one timer for every watcher, at
// most `perTick` checks a tick in turn, stopped when the last is removed; a check that throws is said once and kept
{
  const { createFallback } = require("../src/watch-fallback.js");
  const timers = { made: 0, cleared: 0, fn: null, set(fn) { this.made++; this.fn = fn; return {}; }, clear() { this.cleared++; this.fn = null; } };
  const said = [];
  const fb = createFallback({ perTick: 2, timers, warn: t => said.push(t) });
  const ran = [];
  const stops = [0, 1, 2, 3, 4].map(i => fb.add(() => { ran.push(i); if (i === 4) throw new Error("gone"); }));
  check("fallback: one timer for every check", timers.made === 1 && fb.active, timers.made);
  timers.fn(); timers.fn();
  check("fallback: a tick runs at most perTick checks, in turn", JSON.stringify(ran) === "[0,1,2,3]", ran);
  for (let i = 0; i < 4; i++) timers.fn();   // the rest of the round (4), a round (0 1, 2 3), and 4 again
  check("fallback: a check that throws is said once, and kept", said.length === 1 && /gone/.test(said[0]) && ran.filter(i => i === 4).length === 2, { said, ran });
  stops.forEach(stop => stop());
  check("fallback: the timer stops when the last check is removed, and starts again for a new one", !fb.active && timers.cleared === 1 && (fb.add(() => {}), timers.made === 2), timers);
}

// (2026-12-15) src/watch-fallback.js `createScan`, the check's listing of a folder: a bounded part per call, a round at a
// time, so a name past any fixed count is reached (before, every check listed the same first 4000 names and stopped:
// `zbad.rx` beside 4020 others was never found when its event was lost); and gone with its check (no handle held)
{
  const { createScan, listing, createFallback } = require("../src/watch-fallback.js");
  const big = path.join(ws, ".big"); fs.mkdirSync(path.join(big, "deep"), { recursive: true });
  for (let i = 0; i < 4020; i++) fs.writeFileSync(path.join(big, `n${String(i).padStart(4, "0")}.txt`), "");
  for (let i = 0; i < 3; i++) { fs.mkdirSync(path.join(big, `sub${i}`)); for (let j = 0; j < 1000; j++) fs.writeFileSync(path.join(big, `sub${i}`, `f${j}.txt`), ""); }
  const all = listing(big, true);
  check("scan: a listing has every name, past 4000 (4020 beside 3 folders of 1000)", all.size === 4020 + 4 + 3000, all.size);
  const sc = createScan(big, true, 1000);
  let calls = 0, round;
  while ((round = sc.scan()) === undefined) calls++;
  check("scan: a round over the tree is read a bounded part per call (several calls of at most 1000 names and a folder)", calls >= 3 && round.size === all.size, { calls, size: round.size });
  // events lost: the new names are found by the checks alone, within two rounds, on one shared timer
  const timers = { fn: null, made: 0, cleared: 0, set(fn) { this.made++; this.fn = fn; return {}; }, clear() { this.cleared++; this.fn = null; } };
  const fb = createFallback({ perTick: 4, timers });
  let names = listing(big, true); const found = [];
  const scan = createScan(big, true, 1000);
  const stop = fb.add(() => { const now = scan.scan(); if (now === undefined) return; for (const n of now) if (!names.has(n)) found.push(n); names = now; });
  fs.writeFileSync(path.join(big, "zbad.rx"), "export x = (\n"); fs.writeFileSync(path.join(big, "deep", "zbad.rx"), "");
  let ticks = 0;
  while (found.length < 2 && ticks < 2 * (calls + 2)) { timers.fn(); ticks++; }
  check(`scan: zbad.rx, made untold beside 4020 names (and one in a subfolder), is found within two rounds (${ticks} checks)`, found.includes("zbad.rx") && found.includes(path.join("deep", "zbad.rx")), { found, ticks });
  stop();
  check("scan: removing its check stops the timer; nothing else is held", !fb.active && timers.cleared === 1 && fb.size === 0, timers);
  fs.rmSync(big, { recursive: true, force: true });
  check("scan: a folder gone answers null, not a stale round", createScan(big).scan() === null && listing(big) === null);
}

(async () => {
  try {
    start(ws);
    const clean = await step();
    check("the first build of a clean program reports nothing (Found 0 errors)", clean.count === 0 && !/error|ReactiveScript/.test(clean.text.replace(END, "")), clean);

    const parse = await step(() => put("catalog.rx", original["catalog.rx"] + "\nexport fn broken( {\n"));
    check("a parse error made while watching is reported (no projection, so TypeScript alone passes it), and counted",
      parse.errors.includes("catalog.rx PARSE") && parse.count >= 1 && counted(parse) && /Found \d+ ReactiveScript errors?\./.test(parse.text) && /#parse/.test(parse.text), parse);

    const fixed = await step(() => put("catalog.rx", original["catalog.rx"]));
    check("...and its fix clears it without a restart (Found 0 errors)", fixed.count === 0 && fixed.errors.length === 0 && !/ReactiveScript/.test(fixed.text), fixed);

    const write = await step(() => put("main.rx", original["main.rx"] + "\naction wipe() { products := [] }\n"));
    check("a checker error is reported with its rule, and counted", write.errors.includes("main.rx WRITE_TO_NON_SOURCE") && /\(MO-2\)/.test(write.text) && counted(write), write);

    const other = await step(() => put("catalog.rx", original["catalog.rx"] + "\n// touched\n"));
    check("...and stays while another module changes (main.rx itself unchanged)", other.errors.includes("main.rx WRITE_TO_NON_SOURCE") && counted(other), other);

    await step(() => put("main.rx", original["main.rx"]));
    const added = await step(() => put("broken.rx", "export x = (\n"));
    check("a module added while watching is checked (its parse error reported)", added.errors.includes("broken.rx PARSE") && counted(added), added);
    const deleted = await step(() => fs.rmSync(path.join(ws, "broken.rx")));
    check("...and deleting it removes its report (Found 0 errors)", deleted.count === 0 && deleted.errors.length === 0, deleted);

    const decl = await step(() => put("lib.d.rx", "export pure fn twice(n: string): number\n"));
    check("a .d.rx edited to disagree with its module's types is reported (TY-6), and counted", decl.errors.includes("lib.d.rx DECLARATION_MISMATCH") && counted(decl), decl);
    const declOk = await step(() => put("lib.d.rx", libDecl));
    check("...and its fix clears it", declOk.count === 0 && declOk.errors.length === 0, declOk);

    const pin = await step(() => put("lib.d.rx", "//@ for tsrs ^1.0.0\n" + libDecl));
    check("a declaration pinned outside the installed version is reported (MO-8f)", pin.errors.includes("lib.d.rx DECLARATION_VERSION") && counted(pin), pin);
    await step(() => put("lib.d.rx", libDecl));

    // a module outside `include`, reached only by an import
    const importing = original["main.rx"].replace(/^(import [^\n]*\n)/m, `$1import { helper } from "./sub/helper.rx"\n`) + "\nexport h = helper(1)\n";
    const imported = await step(() => put("main.rx", importing));
    check("a module reached only by an import, clean, reports nothing", imported.count === 0 && imported.errors.length === 0, imported);
    const helperBad = await step(() => put("sub/helper.rx", "export fn helper(n: number): number { n + 1 }\naction wipe() { helper := 2 }\nexport y = (\n"));
    const helperFile = path.join("sub", "helper.rx");
    check("...edited to fail to parse, is reported on its own file", helperBad.errors.some(e => e === `${helperFile} PARSE`) && counted(helperBad), helperBad);
    const touchedMain = await step(() => put("main.rx", importing + "// touched\n"));
    check("...and stays reported when only its importer changes (TypeScript reuses it unchanged)", touchedMain.errors.some(e => e === `${helperFile} PARSE`) && counted(touchedMain), touchedMain);
    const dropped = await step(() => put("main.rx", original["main.rx"]));
    check("...and leaves when nothing imports it any more (the file itself still there)", dropped.count === 0 && dropped.errors.length === 0, dropped);

    const typeAndCrate = await step(() => put("main.rx", original["main.rx"] + "\nexport s: string = 1\naction wipe() { products := [] }\n"));
    check("a TypeScript error and a crate error together: both reported, tsc's count is their sum",
      typeAndCrate.errors.some(e => /^main\.rx TS\d+$/.test(e)) && typeAndCrate.errors.includes("main.rx WRITE_TO_NON_SOURCE") && counted(typeAndCrate) && typeAndCrate.count >= 2, typeAndCrate);
    const allFixed = await step(() => put("main.rx", original["main.rx"]));
    check("...and both fixed, Found 0 errors", allFixed.count === 0 && allFixed.errors.length === 0, allFixed);
    child.kill();

    // TY-4b: a JS module typed only by the .d.rx beside it (no .d.ts on disk: rx-tsc's file system answers for
    // `kit.d.mts`), the .d.rx outside `include`. Its edits reach TypeScript's types, by the file system's events.
    const ty = path.join(ws, "ty4b"); fs.mkdirSync(ty);
    fs.symlinkSync(nm, path.join(ty, "node_modules"), "dir");
    const tyPut = (f, t) => fs.writeFileSync(path.join(ty, f), t);
    tyPut("tsconfig.json", JSON.stringify({ compilerOptions: JSON.parse(fs.readFileSync(path.join(ws, "tsconfig.json"), "utf8")).compilerOptions, include: ["main.rx"] }));
    tyPut("kit.mjs", "export const twice = n => n * 2;\n");
    const kitNum = "export pure fn twice(n: number): number\n", kitStr = "export pure fn twice(n: string): number\n";
    tyPut("kit.d.rx", kitNum);
    tyPut("main.rx", 'import { twice } from "./kit.mjs"\nexport default component App() {\n  a = twice(2)\n  <p>{a}</p>\n}\n');
    start(ty);
    const tyClean = await step();
    check("TY-4b: a JS module typed by its .d.rx passes", tyClean.count === 0, tyClean);
    const tyBad = await step(() => tyPut("kit.d.rx", kitStr));
    check("...the .d.rx (outside include) edited while watching: tsc rebuilds, with its new types (TS2345 on the .rx)", tyBad.errors.some(e => /^main\.rx TS2345$/.test(e)) && counted(tyBad), tyBad);
    const tyFixed = await step(() => tyPut("kit.d.rx", kitNum));
    check("...edited back: the error leaves (every edit, not only the first)", tyFixed.count === 0 && tyFixed.errors.length === 0, tyFixed);
    const tyRenamed = await step(() => { tyPut("kit.d.rx.tmp", kitStr); fs.renameSync(path.join(ty, "kit.d.rx.tmp"), path.join(ty, "kit.d.rx")); });
    check("...saved as an editor saves (a new file renamed over it)", tyRenamed.errors.some(e => /^main\.rx TS2345$/.test(e)) && counted(tyRenamed), tyRenamed);
    // a higher-priority declaration created beside it (`kit.mjs.d.rx` over `kit.d.rx`): the stand-in is resolved again
    const tyNum = await step(() => tyPut("kit.d.rx", kitNum));
    check("...back to numbers: 0 errors", tyNum.count === 0, tyNum);
    const tyOver = await step(() => tyPut("kit.mjs.d.rx", kitStr));
    check("...kit.mjs.d.rx (strings) created over kit.d.rx (numbers): it takes over (TS2345)", tyOver.errors.some(e => /^main\.rx TS2345$/.test(e)) && counted(tyOver), tyOver);
    const tyOverEdit = await step(() => tyPut("kit.mjs.d.rx", kitNum));
    check("...and its edits are followed (back to 0)", tyOverEdit.count === 0, tyOverEdit);
    const tyOverStr = await step(() => tyPut("kit.mjs.d.rx", kitStr));
    check("...and again (TS2345)", tyOverStr.errors.some(e => /^main\.rx TS2345$/.test(e)) && counted(tyOverStr), tyOverStr);
    // a physical declaration written over the stand-in wins over it
    const tyReal = await step(() => tyPut("kit.d.mts", "export declare function twice(n: number): number;\n"));
    check("...a real kit.d.mts (numbers) written over the stand-in: it wins (no TypeScript error; TY-6 holds kit.mjs.d.rx to it)", !tyReal.timedOut && !tyReal.errors.some(e => / TS\d+$/.test(e)) && tyReal.errors.includes("kit.mjs.d.rx DECLARATION_MISMATCH") && counted(tyReal), tyReal);
    const tyRealEdit = await step(() => tyPut("kit.d.mts", "export declare function twice(n: string): number;\n"));
    check("...and its edits are followed (TS2345)", tyRealEdit.errors.some(e => /^main\.rx TS2345$/.test(e)) && counted(tyRealEdit), tyRealEdit);
    child.kill();

    // A JS module with no types, its .d.rx written while watching (then deleted, made again, replaced by rename): each
    // build gives what a one-shot run on the same files gives. Controls: the same calls typed to pass, and an unrelated
    // .d.rx (no module beside it) that must change nothing.
    const oneShot = dir => {
      const r = spawnSync(process.execPath, [path.join(__dirname, "../bin/tsc.js")], { cwd: dir, encoding: "utf8" });
      const text = r.stdout + r.stderr;
      return { status: r.status, text, errors: [...text.matchAll(/^(\S.*?)(?::\d+:\d+ -|\(\d+,\d+\):) error (\S+?):/gm)].map(m => `${m[1]} ${m[2]}`).sort() };
    };
    const same = (w, o) => JSON.stringify([...w.errors].sort()) === JSON.stringify(o.errors) && (w.count === 0) === (o.status === 0);
    const late = path.join(ws, "late"); fs.mkdirSync(late);
    fs.symlinkSync(nm, path.join(late, "node_modules"), "dir");
    const lPut = (f, t) => fs.writeFileSync(path.join(late, f), t);
    lPut("tsconfig.json", JSON.stringify({ compilerOptions: JSON.parse(fs.readFileSync(path.join(ws, "tsconfig.json"), "utf8")).compilerOptions, include: ["main.rx"] }));
    lPut("kit.mjs", "export const twice = n => n * 2;\n");
    lPut("main.rx", 'import { twice } from "./kit.mjs"\nexport default component App() {\n  a = twice(2)\n  <p>{a}</p>\n}\n');
    start(late);
    const untyped = await step();
    check("a JS module with no types and no .d.rx: untyped (no TypeScript error; io by default), as one-shot", !untyped.errors.some(e => / TS\d+$/.test(e)) && same(untyped, oneShot(late)), untyped);
    const created = await step(() => lPut("kit.d.rx", kitStr));
    const createdOne = oneShot(late);
    check("...its .d.rx created while watching types it at once (TS2345), as one-shot does", created.errors.some(e => /^main\.rx TS2345$/.test(e)) && counted(created) && same(created, createdOne), { created, createdOne });
    const unrelated = await step(() => lPut("other.d.rx", kitStr), 4000);
    check("control: an unrelated .d.rx created changes nothing (TS2345 stays, nothing else)", unrelated.timedOut || (same(unrelated, oneShot(late)) && counted(unrelated)), unrelated);
    const removed = await step(() => fs.rmSync(path.join(late, "kit.d.rx")));
    check("...deleted: untyped again (no TypeScript error), as one-shot", !removed.timedOut && !removed.errors.some(e => / TS\d+$/.test(e)) && same(removed, oneShot(late)), removed);
    const again = await step(() => lPut("kit.d.rx", kitStr));
    check("...made again: TS2345 again", again.errors.some(e => /^main\.rx TS2345$/.test(e)) && counted(again) && same(again, oneShot(late)), again);
    const swapped = await step(() => { lPut("kit.d.rx.tmp", kitNum); fs.renameSync(path.join(late, "kit.d.rx.tmp"), path.join(late, "kit.d.rx")); });
    check("...replaced by rename with passing types: 0 errors, as one-shot", swapped.count === 0 && same(swapped, oneShot(late)), swapped);
    const gone = await step(() => fs.rmSync(path.join(late, "kit.d.rx")));
    const back = await step(() => { lPut("kit.d.rx.tmp", kitStr); fs.renameSync(path.join(late, "kit.d.rx.tmp"), path.join(late, "kit.d.rx")); });
    check("...deleted, then created by rename: TS2345, as one-shot", !gone.errors.some(e => / TS\d+$/.test(e)) && JSON.stringify([...gone.errors].sort()) === JSON.stringify([...untyped.errors].sort()) && back.errors.some(e => /^main\.rx TS2345$/.test(e)) && same(back, oneShot(late)), { gone, back });
    child.kill();

    // A JS module with types of its own (lib.d.ts): its .d.rx (outside include) is read only by the ReactiveScript
    // checks. Its edits re-run the report without a TypeScript rebuild: the crate's checker (a row no longer pure is
    // IO_IN_REACTIVE), TY-6, and in strict mode the rows' verification (UNVERIFIED_ROW, `trusted`, the record beside it).
    const own = path.join(ws, "own"); fs.mkdirSync(own);
    fs.symlinkSync(nm, path.join(own, "node_modules"), "dir");
    const oPut = (f, t) => fs.writeFileSync(path.join(own, f), t);
    oPut("tsconfig.json", JSON.stringify({ compilerOptions: JSON.parse(fs.readFileSync(path.join(ws, "tsconfig.json"), "utf8")).compilerOptions, include: ["main.rx"], reactivescript: { strict: true } }));
    oPut("lib.js", "export const twice = n => n * 2;\n");
    oPut("lib.d.ts", "export declare function twice(n: number): number;\n");
    const pureT = "export pure fn twice(n: number): number trusted\n";
    oPut("lib.d.rx", pureT);
    oPut("main.rx", 'import { twice } from "./lib.js"\nexport default component App() {\n  a = twice(2)\n  <p>{a}</p>\n}\n');
    start(own);
    const ownClean = await step();
    check("own types + trusted pure .d.rx, strict: 0 errors, as one-shot", ownClean.count === 0 && same(ownClean, oneShot(own)), ownClean);
    const io = await step(() => oPut("lib.d.rx", "export fn twice(n: number): number trusted\n"));
    check("...the row made io while watching: the crate's checker reports it on main.rx (no TypeScript change), as one-shot",
      io.errors.some(e => /^main\.rx [A-Z_]+$/.test(e)) && counted(io) && same(io, oneShot(own)), io);
    const ioBack = await step(() => oPut("lib.d.rx", pureT));
    check("...and back: 0 errors", ioBack.count === 0 && same(ioBack, oneShot(own)), ioBack);
    const untrusted = await step(() => oPut("lib.d.rx", "export pure fn twice(n: number): number\n"));
    check("strict: `trusted` dropped while watching: UNVERIFIED_ROW, as one-shot", untrusted.errors.includes("lib.d.rx UNVERIFIED_ROW") && counted(untrusted) && same(untrusted, oneShot(own)), untrusted);
    const record = await step(() => oPut("lib.verified.json", "{}\n"));
    check("strict: a record written beside it re-runs the report (still unverified: an empty record), as one-shot", !record.timedOut && record.errors.includes("lib.d.rx UNVERIFIED_ROW") && same(record, oneShot(own)), record);
    const mismatch = await step(() => oPut("lib.d.rx", "export pure fn twice(n: string): number trusted\n"));
    check("TY-6: the .d.rx made to disagree with lib.d.ts: DECLARATION_MISMATCH, as one-shot", mismatch.errors.includes("lib.d.rx DECLARATION_MISMATCH") && counted(mismatch) && same(mismatch, oneShot(own)), mismatch);
    const ownBack = await step(() => { oPut("lib.d.rx.tmp", pureT); fs.renameSync(path.join(own, "lib.d.rx.tmp"), path.join(own, "lib.d.rx")); });
    check("...replaced by rename with the clean row: 0 errors", ownBack.count === 0 && same(ownBack, oneShot(own)), ownBack);
    const quiet = await step(() => oPut("unrelated.txt", "x\n"), 4000);
    check("control: an unrelated file beside it starts no report", quiet.timedOut, { count: quiet.count });
    // the browser probe, and a local dependency a record was verified against, re-run the report
    oPut("dep.js", "export const k = 1;\n");
    const depRecord = await step(() => oPut("lib.verified.json", JSON.stringify({ inputs: { "dependency dep.js": "0" } }) + "\n"));
    check("a record naming a local dependency re-runs the report, as one-shot", !depRecord.timedOut && same(depRecord, oneShot(own)), depRecord);
    const depEdit = await step(() => oPut("dep.js", "export const k = 2;\n"));
    check("...an edit to that dependency re-runs the report, as one-shot", !depEdit.timedOut && same(depEdit, oneShot(own)), depEdit);
    const probeEdit = await step(() => oPut("lib.browser.mjs", "export const probes = {};\n"));
    check("...an edit to lib.browser.mjs (its browser probe) re-runs the report, as one-shot", !probeEdit.timedOut && same(probeEdit, oneShot(own)), probeEdit);
    child.kill();

    // `include: ["host.ts"]`, the host importing main.rx (no `.rx` root): a report-only run (the own-typed lib's .d.rx
    // made io) still checks main.rx — the modules the last build reached are kept
    const hosted = path.join(ws, "hosted"); fs.mkdirSync(hosted);
    fs.symlinkSync(nm, path.join(hosted, "node_modules"), "dir");
    const hPut = (f, t) => fs.writeFileSync(path.join(hosted, f), t);
    hPut("tsconfig.json", JSON.stringify({ compilerOptions: JSON.parse(fs.readFileSync(path.join(ws, "tsconfig.json"), "utf8")).compilerOptions, include: ["host.ts"] }));
    hPut("lib.js", "export const twice = n => n * 2;\n");
    hPut("lib.d.ts", "export declare function twice(n: number): number;\n");
    hPut("lib.d.rx", "export pure fn twice(n: number): number\n");
    hPut("main.rx", 'import { twice } from "./lib.js"\nexport default component App() {\n  a = twice(2)\n  <p>{a}</p>\n}\n');
    hPut("host.ts", 'import App from "./main.rx";\nexport const app = App;\n');
    start(hosted);
    const hClean = await step();
    check("host.ts root importing main.rx: as one-shot", same(hClean, oneShot(hosted)), hClean);
    const hIo = await step(() => hPut("lib.d.rx", "export fn twice(n: number): number\n"));
    const hIoOne = oneShot(hosted);
    check("...the own-typed lib's row made io (report only): main.rx still checked, as one-shot", !hIo.timedOut && hIo.errors.some(e => /^main\.rx [A-Z_]+$/.test(e)) && counted(hIo) && same(hIo, hIoOne), { hIo, hIoOne });
    const hIo2 = await step(() => hPut("lib.d.rx", "export fn twice(n: number): number\n// again\n"));
    check("...and on the next report-only run too", !hIo2.timedOut && hIo2.errors.some(e => /^main\.rx [A-Z_]+$/.test(e)) && counted(hIo2), hIo2);
    const hTs = await step(() => hPut("host.ts", 'import App from "./main.rx";\nexport const app = App; // edited\n'));
    const hTsOne = oneShot(hosted);
    check("...then a tsc rebuild on host.ts alone: main.rx still checked, as one-shot", !hTs.timedOut && counted(hTs) && same(hTs, hTsOne), { hTs, hTsOne });
    child.kill();

    // An installed package's own `dist/index.d.rx` (found by its `reactivescript` condition; TypeScript reads its
    // projection `.d.ts`): a signature-only edit — `drops(["onClick"])` added, removed, added — changes the crate's
    // REJECTION_DROPPED on the app and nothing of TypeScript's. Each build agrees with one-shot.
    const pkgWs = path.join(ws, "pkg"), mod = path.join(pkgWs, "node_modules/test-ui");
    fs.mkdirSync(path.join(mod, "src"), { recursive: true });
    for (const n of ["solid-js", "@solidjs", "tsrs"]) fs.symlinkSync(path.join(repo, "ref/node_modules", n), path.join(pkgWs, "node_modules", n), "dir");
    fs.writeFileSync(path.join(mod, "package.json"), JSON.stringify({ name: "test-ui", type: "module", version: "1.0.0", peerDependencies: { "@solidjs/web": "*" },
      exports: { ".": { reactivescript: "./dist/index.d.rx", "rx-projection": "./dist/index.d.ts", types: "./dist/index.abi.d.ts", browser: "./dist/browser/index.js", node: "./dist/server/index.js", default: "./dist/browser/index.js" } } }));
    fs.writeFileSync(path.join(mod, "src/index.rx"), "export component Button(props: { onClick: () => void }) { <button>ok</button> }\n");
    const lib = spawnSync(path.join(repo, "compiler/target/release/rxc"), ["build", "--lib", mod], { encoding: "utf8" });
    if (lib.status) check("rxc build --lib for the installed-package case", false, lib.stderr);
    else {
      const sig = fs.readFileSync(path.join(mod, "dist/index.d.rx"), "utf8").trimEnd();
      // A changed public signature travels with its metadata and both entry stamps.
      const sign = drop => {
        const next = sig + (drop ? ' drops(["onClick"])' : "") + "\n";
        const at = name => path.join(mod, "dist", name);
        const meta = JSON.parse(fs.readFileSync(at("index.rx.json"), "utf8"));
        const signature = require("node:crypto").createHash("sha256").update(next).digest("hex");
        for (const target of ["browser", "server"]) {
          const entry = at(target + "/index.js");
          fs.writeFileSync(entry, fs.readFileSync(entry, "utf8").replace(meta.signature, signature));
        }
        fs.writeFileSync(at("index.rx.json"), JSON.stringify({ ...meta, signature }));
        fs.writeFileSync(at("index.d.rx"), next);
      };
      fs.writeFileSync(path.join(pkgWs, "tsconfig.json"), JSON.stringify({ compilerOptions: { target: "ES2022", module: "ESNext", moduleResolution: "Bundler", strict: true, noImplicitAny: false, jsx: "preserve", jsxImportSource: "@solidjs/web", skipLibCheck: true, noEmit: true }, include: ["*.rx"] }));
      const app = 'import { Button } from "test-ui"\naction save() rejects(Error) { let r = await fetch("save") }\nexport default component App() { <Button onClick={save} /> }\n';
      fs.writeFileSync(path.join(pkgWs, "main.rx"), app);
      start(pkgWs);
      const pClean = await step();
      check("installed package: clean, as one-shot", pClean.count === 0 && same(pClean, oneShot(pkgWs)), pClean);
      const pDrop = await step(() => sign(true));
      check("...its dist/index.d.rx gains drops([\"onClick\"]) while watching: REJECTION_DROPPED on main.rx, as one-shot", pDrop.errors.includes("main.rx REJECTION_DROPPED") && counted(pDrop) && same(pDrop, oneShot(pkgWs)), pDrop);
      const pTouch = await step(() => fs.writeFileSync(path.join(pkgWs, "main.rx"), app + "\n"));
      check("...stays across a TypeScript rebuild of the app", pTouch.errors.includes("main.rx REJECTION_DROPPED") && counted(pTouch), pTouch);
      const pBack = await step(() => sign(false));
      check("...the drop removed after that rebuild: cleared (0 errors), as one-shot", pBack.count === 0 && same(pBack, oneShot(pkgWs)), pBack);
      const pAgain = await step(() => sign(true));
      check("...and added again: reported again", pAgain.errors.includes("main.rx REJECTION_DROPPED") && counted(pAgain) && same(pAgain, oneShot(pkgWs)), pAgain);
    }
    child?.kill();

    // (2026-12-17, contract rows 3) An installed package checked against a JS package's shipped declaration: that
    // declaration says its callback is no longer `handler` (an install replaced it); with the app's next edit the watch
    // reports STALE_PACKAGE, as one-shot does, and clears when the declaration says what it said.
    const jsWs = path.join(ws, "jsdecl"), tick = path.join(jsWs, "node_modules/test-tick"), jsleaf = path.join(jsWs, "node_modules/test-jsleaf");
    fs.mkdirSync(path.join(tick, "src"), { recursive: true }); fs.mkdirSync(jsleaf, { recursive: true });
    for (const n of ["solid-js", "@solidjs", "tsrs"]) fs.symlinkSync(path.join(repo, "ref/node_modules", n), path.join(jsWs, "node_modules", n), "dir");
    const leafDecl = "export pure fn later(f: handler () => void): () => void instantiates\n";
    fs.writeFileSync(path.join(jsleaf, "package.json"), JSON.stringify({ name: "test-jsleaf", type: "module", version: "1.0.0", main: "index.js", types: "index.d.ts" }));
    fs.writeFileSync(path.join(jsleaf, "index.js"), "export const later = f => () => { setTimeout(f) };\n");
    fs.writeFileSync(path.join(jsleaf, "index.d.ts"), "export declare const later: (f: () => void) => () => void;\n");
    fs.writeFileSync(path.join(jsleaf, "index.d.rx"), leafDecl);
    fs.writeFileSync(path.join(tick, "package.json"), JSON.stringify({ name: "test-tick", type: "module", version: "1.0.0", dependencies: { "test-jsleaf": "*" }, peerDependencies: { "@solidjs/web": "*" },
      exports: { ".": { reactivescript: "./dist/index.d.rx", "rx-projection": "./dist/index.d.ts", types: "./dist/index.abi.d.ts", browser: "./dist/browser/index.js", node: "./dist/server/index.js", default: "./dist/browser/index.js" } } }));
    fs.writeFileSync(path.join(tick, "src/index.rx"), 'import { later } from "test-jsleaf"\nexport fn tick() { source n := 0\n go = later(() => { n := v => v + 1 })\n { n, go } }\n');
    const tickLib = spawnSync(path.join(repo, "compiler/target/release/rxc"), ["build", "--lib", tick], { encoding: "utf8" });
    if (tickLib.status) check("rxc build --lib for the JS-declaration case", false, tickLib.stdout + tickLib.stderr);
    else {
      fs.writeFileSync(path.join(jsWs, "tsconfig.json"), JSON.stringify({ compilerOptions: { target: "ES2022", module: "ESNext", moduleResolution: "Bundler", strict: true, noImplicitAny: false, jsx: "preserve", jsxImportSource: "@solidjs/web", skipLibCheck: true, noEmit: true }, include: ["*.rx"] }));
      const jApp = 'import { tick } from "test-tick"\nexport default component App() { t = tick()\n <button onClick={() => { t.go() }}>{t.n}</button> }\n';
      let touches = 0;
      const jTouch = () => fs.writeFileSync(path.join(jsWs, "main.rx"), jApp + "\n".repeat(++touches % 2));
      fs.writeFileSync(path.join(jsWs, "main.rx"), jApp);
      start(jsWs);
      const jClean = await step();
      check("installed package over a JS declaration: clean, as one-shot", jClean.count === 0 && same(jClean, oneShot(jsWs)), jClean);
      const jStale = await step(() => { fs.writeFileSync(path.join(jsleaf, "index.d.rx"), leafDecl.replace("handler ", "")); jTouch(); });
      check("...the JS package's declaration drops `handler`, then main.rx is edited: STALE_PACKAGE, as one-shot", jStale.errors.some(e => / STALE_PACKAGE$/.test(e)) && same(jStale, oneShot(jsWs)), jStale);
      const jBack = await step(() => { fs.writeFileSync(path.join(jsleaf, "index.d.rx"), "// restored\n" + leafDecl); jTouch(); });
      check("...the declaration says it again (a comment added): cleared, as one-shot", jBack.count === 0 && same(jBack, oneShot(jsWs)), jBack);
    }
    child?.kill();

    // (2026-12-15) The file system's events lost — none delivered for this folder (RX_TSC_DROP_EVENTS), as FSEvents under
    // load does: the shared check (RX_TSC_POLL_MS) still finds a .d.rx edited (TY-4b, where tsc would have polled), a new
    // module in `include`'s folder (a root no event told tsc of) and its deletion — each within a check and a build (15s:
    // a rebuild alone takes seconds on a loaded machine; the other steps here wait up to 60s for an event).
    const lossy = path.join(ws, "lossy"); fs.mkdirSync(lossy);
    fs.symlinkSync(nm, path.join(lossy, "node_modules"), "dir");
    const xPut = (f, t) => fs.writeFileSync(path.join(lossy, f), t);
    xPut("tsconfig.json", JSON.stringify({ compilerOptions: JSON.parse(fs.readFileSync(path.join(ws, "tsconfig.json"), "utf8")).compilerOptions, include: ["*.rx"] }));
    xPut("kit.mjs", "export const twice = n => n * 2;\n");
    xPut("kit.d.rx", "export pure fn twice(n: number): number\n");
    xPut("main.rx", 'import { twice } from "./kit.mjs"\nexport default component App() {\n  a = twice(2)\n  <p>{a}</p>\n}\n');
    const poll = Number(process.env.RX_TSC_POLL_MS_UNDER_TEST) || 200;
    start(lossy, { RX_TSC_DROP_EVENTS: "[\\\\/]lossy([\\\\/]|$)", RX_TSC_POLL_MS: String(poll) });
    const xClean = await step();
    check("events lost: the first build is clean", xClean.count === 0, xClean);
    const xBad = await step(() => xPut("kit.d.rx", "export pure fn twice(n: string): number\n"), 15000);
    check("events lost: a .d.rx edit is still found (the shared check), tsc rebuilds with its types (TS2345)", !xBad.timedOut && xBad.errors.some(e => /^main\.rx TS2345$/.test(e)) && counted(xBad), xBad);
    const xRoot = await step(() => xPut("extra.rx", "export x = (\n"), 15000);
    check("events lost: a module added in include's folder becomes a root (its parse error reported)", !xRoot.timedOut && xRoot.errors.includes("extra.rx PARSE") && counted(xRoot), xRoot);
    const xGone = await step(() => fs.rmSync(path.join(lossy, "extra.rx")), 15000);
    check("...and its deletion is found too (only main.rx's error left)", !xGone.timedOut && !xGone.errors.includes("extra.rx PARSE") && counted(xGone), xGone);
    // (2026-12-15) ...beside more names than a check used to read: 4020 unrelated files, then zbad.rx, its event lost too
    for (let i = 0; i < 4020; i++) fs.writeFileSync(path.join(lossy, `pad${String(i).padStart(4, "0")}.txt`), "");
    const xMany = await step(() => xPut("zbad.rx", "export x = (\n"), 20000);
    check("events lost: a module added beside 4020 other names is found too (its parse error reported)", !xMany.timedOut && xMany.errors.includes("zbad.rx PARSE") && counted(xMany), xMany);
    const xManyGone = await step(() => fs.rmSync(path.join(lossy, "zbad.rx")), 20000);
    check("...and its deletion", !xManyGone.timedOut && !xManyGone.errors.includes("zbad.rx PARSE") && counted(xManyGone), xManyGone);
  } finally { child?.kill(); }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
