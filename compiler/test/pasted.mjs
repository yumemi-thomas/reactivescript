// 99, the seventh review's C2 (2026-12-02): every refusal message the review's apps met prints a spelling that works
// when it is pasted as printed. Each app is its first pass (compiler/test/pasted/<app>/main.rx.txt, as the review's
// sub-agents wrote it: r7/apps/*/main.v1.rx.txt), refused; this takes the spelling out of each message — the text in
// its backticks, never one written here — puts it where the message says, and asks again, until rx-tsc (TypeScript and
// the crate) and both checkers accept the program; then it runs in Chromium, on Solid's development and production
// builds, and what the page shows is what the app is for. The review counted 15 causes of refusal over 13 apps, 9 of
// whose printed spellings did not work: here each cause is met in the app that met it.
//  - b02 (@solid-primitives/drag-drop): a choice laid out by Prettier (`?` begins a line), two SNAPSHOT_ARGUMENTs
//    (`peek(…)`), the drag's `onDragEnd` (an `extend` row, since 2026-12-02: a field carries its word), and
//    `<ctx.Provider>` (the JS hand-back the message prints, two files of one line).
//  - b03 (@solid-primitives/scheduled): `debounce` bound where the component is made (`extend fn debounce instantiates`).
//  - b04 (@solid-primitives/websocket): `patch`'s draft (the field written `handler (draft draft: S, msg: T) => void` in
//    the row, written whole over the draft). Not run: it needs a WebSocket server (the review's `ws` server ran it in
//    both builds, and so did this round's, by hand).
//  - b06: a listener given to a library's `.on("zoom", …)` where the component is made (the named action the message
//    prints); d3-zoom itself is not in the benchmark's install, so `.on` is a stand-in's.
//  - b07 (@dschz/solid-flow): two stores made by the library (`extend fn … instantiates`, twice).
//  - b08 (@solid-primitives/notification): `onClose` in the hook's options (an `extend` row; new on 2026-12-02).
//  - b09 (@formisch/solid, valibot): a namespace import (the names the message lists), valibot's builders (`import
//    pure`), `createForm` (`instantiates`), `getInput` (`import pure`, printed first since 2026-12-02: with
//    `instantiates` the form's input was never stored), and no SNAPSHOT_KEPT on the form's seed (a cascade).
//  - b11 (@solid-primitives/storage): a helper of the app's with no declaration (the command, then `ref` and `pure`).
//  - b13 (@solid-primitives/upload): a library's `ref` field read in an action (rx-tsc's TS2345; no message now).
// Needs what bench/run.mjs needs (the crate, the runtime's build, bench/.out/ws).   node compiler/test/pasted.mjs
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { ws, repo, workspace, both, rxTsc, Runner } from "../../bench/harness.mjs";
import { appliers } from "./paste-apply.mjs";

workspace();
const fixtures = path.join(path.dirname(fileURLToPath(import.meta.url)), "pasted");
const root = path.join(ws, "pasted"); rmSync(root, { recursive: true, force: true }); mkdirSync(root, { recursive: true });
let pass = 0, fail = 0;
const check = (name, ok, got) => { ok ? pass++ : fail++; console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n    ${String(typeof got === "string" ? got : JSON.stringify(got)).slice(0, 1200)}`}`); return ok; };
const stage = name => { const d = path.join(root, name); cpSync(path.join(fixtures, name), d, { recursive: true }); renameSync(path.join(d, "main.rx.txt"), path.join(d, "main.rx")); return d; };
const read = (d, f) => readFileSync(path.join(d, f), "utf8");
const write = (d, f, s) => { mkdirSync(path.dirname(path.join(d, f)), { recursive: true }); writeFileSync(path.join(d, f), s); };
const append = (d, f, line) => write(d, f, (existsSync(path.join(d, f)) ? read(d, f) : "") + line + "\n");
/** What rx-tsc says of the project: the crate's diagnostics (`main.rx:L:C - error CODE: msg (RULE)`) and TypeScript's. */
const said = d => {
  const out = String(rxTsc(d)); const ds = [];
  for (const l of out.split("\n")) {
    let m = /^(\S+?):(\d+):\d+ - error ([A-Z][A-Z_0-9]+): (.*)$/.exec(l); if (m) { ds.push({ file: m[1], line: +m[2], code: m[3], msg: m[4] }); continue; }
    m = /^(\S+?)\((\d+),\d+\): error (TS\d+): (.*)$/.exec(l); if (m) ds.push({ file: m[1], line: +m[2], code: m[3], msg: m[4] });
  }
  return { out, ds };
};
/** The message's spellings: the text in each pair of backticks, in order. */
const ticks = msg => [...msg.matchAll(/`([^`]+)`/g)].map(m => m[1]);
const lines = (d, f = "main.rx") => read(d, f).split("\n");
const setLines = (d, xs, f = "main.rx") => write(d, f, xs.join("\n"));
/** Each message of `code`, pasted by `paste(message, dir)`, until rx-tsc says none (at most `n` rounds). */
function pasteAll(d, code, paste, n = 6) {
  for (let i = 0; i < n; i++) {
    const s = said(d).ds.filter(x => x.code === code); if (!s.length) return true;
    // (a message with no spelling where this looks for one is a failure of the message, said as one)
    try { paste(s[0], d); } catch (e) { check(`${path.basename(d)}: ${code} prints a spelling to paste`, false, `${e.message} — the message: ${s[0].msg}`); return false; }
  }
  return !said(d).ds.some(x => x.code === code);
}
/** Accepted by rx-tsc, and by both checkers alike. */
function accepted(name, d) {
  const s = said(d); const r = both(path.join(d, "main.rx"));
  return check(`${name}: pasted as printed, rx-tsc and both checkers accept it`, !s.ds.length && !s.out.trim() && r.agree && !r.crate.diagnostics.length && !r.ref.diagnostics.length, `${s.out.slice(0, 900)} | crate: ${r.crate.diagnostics.map(x => x.code).join(",")} ref: ${r.ref.diagnostics.map(x => x.code).join(",")}`);
}
const sleep = ms => new Promise(res => setTimeout(res, ms));
/** The steps the review's runner took (r7/rt.mjs): what `.out` says after each, and what was evaluated. */
async function play(h, page, steps) {
  const text = async () => { try { return (await h.text(page, ".out")).replace(/\s+/g, " ").trim(); } catch (e) { return `ERR ${String(e.message).slice(0, 80)}`; } };
  const seen = [await text()];
  for (const s of steps) {
    if (s.click) { try { await page.click(s.click, { timeout: 3000 }); } catch (e) { seen.push(`click ${s.click} failed`); } await sleep(s.then ?? 300); }
    if (s.dblclick) { try { await page.dblclick(s.dblclick, { timeout: 3000 }); } catch { seen.push("dblclick failed"); } await sleep(300); }
    if (s.fill) { try { await page.fill(s.fill, s.value, { timeout: 3000 }); } catch { seen.push(`fill ${s.fill} failed`); } await sleep(200); }
    if (s.press) { await page.keyboard.press(s.press); await sleep(300); }
    if (s.wait) await sleep(s.wait);
    if (s.drag) { try { await page.dragAndDrop(s.drag, s.to, { timeout: 3000 }); } catch { seen.push("drag failed"); } await sleep(300); }
    if (s.select) { try { await page.selectOption(s.select, s.value, { timeout: 3000 }); } catch { seen.push("select failed"); } await sleep(300); }
    if (s.reload) { await page.reload(); await sleep(600); }
    if (s.eval) { let v; try { v = await page.evaluate(s.eval); } catch (e) { v = `ERR ${e.message}`; } seen.push(`eval ${JSON.stringify(v)}`); continue; }
    seen.push(await text());
  }
  return seen;
}
/** Run in both builds: the same frames, nothing on the console, and `want` holds of the frames. */
async function runs(name, d, want) {
  const steps = existsSync(path.join(d, "steps.json")) ? JSON.parse(read(d, "steps.json")) : [];
  const got = [];
  for (const production of [false, true]) {
    const h = new Runner(d, "main.rx", undefined, { production });
    try { const page = await h.open(await h.serve()); await sleep(400); got.push({ frames: await play(h, page, steps), problems: h.problems }); }
    catch (e) { got.push({ frames: [`run threw: ${String(e.message ?? e).slice(0, 300)}`], problems: [] }); }
    await h.close().catch(() => {});
  }
  const [dev, prod] = got;
  check(`${name}: runs, the same frames in Solid's development and production builds, nothing on the console`, JSON.stringify(dev.frames) === JSON.stringify(prod.frames) && !dev.problems.length && !prod.problems.length, { dev, prod });
  check(`${name}: …and does what the app is for`, want(dev.frames.join("\n")), dev.frames.join("\n"));
}

// (PASTED_ONLY=<part of a name>: the generic cases of that name alone, the apps not run)
if (!process.env.PASTED_ONLY) {
// ---------------------------------------------------------------- b02: a kanban board on @solid-primitives/drag-drop
{
  const d = stage("b02");
  const first = said(d).ds.map(x => x.code);
  check("b02: refused as the review met it, less the leading `?` (now read as a choice)", !first.includes("PARSE") && first.includes("SNAPSHOT_ARGUMENT") && first.includes("UNKNOWN_COMPONENT") && first.includes("REACTIVE_WRITE_IN_OWNED_SCOPE"), first);
  // SNAPSHOT_ARGUMENT: "…or pass peek(…)": the argument the message names, given through peek
  pasteAll(d, "SNAPSHOT_ARGUMENT", (m, d) => {
    const callee = /^(\w+)\(…\)/.exec(m.msg)[1], spelled = ticks(m.msg).includes("peek(…)") || /pass peek\(…\)/.test(m.msg);
    if (!spelled) throw new Error(`no peek(…) in: ${m.msg}`);
    const xs = lines(d); xs[m.line - 1] = xs[m.line - 1].replace(new RegExp(`${callee}\\(([^()]*)\\)`), `${callee}(peek($1))`); setLines(d, xs);
  });
  // REACTIVE_WRITE_IN_OWNED_SCOPE on `onDragEnd`: "…say so over the draft, in rx-types/X.d.rx, `extend fn …`"
  pasteAll(d, "REACTIVE_WRITE_IN_OWNED_SCOPE", (m, d) => { const f = /in (rx-types\/\S+?\.d\.rx)/.exec(m.msg)[1]; append(d, f, ticks(m.msg).find(t => t.startsWith("extend fn"))); });
  // UNKNOWN_COMPONENT on <ctx.Provider>: "Write `js` in ./a.js and `row` in ./a.d.rx beside it, then `import`, `binding` in the component, and <Tag> here"
  pasteAll(d, "UNKNOWN_COMPONENT", (m, d) => {
    const [js, row, imp, binding] = ticks(m.msg).slice(-4), [, jsFile, rowFile] = /in (\.\/\S+?\.js) and .* in (\.\/\S+?\.d\.rx)/.exec(m.msg);
    const tag = /^<([\w.]+)>/.exec(m.msg)[1], to = /and <(\w+)> here/.exec(m.msg)[1];
    write(d, jsFile, js + "\n"); write(d, rowFile, row + "\n");
    const xs = lines(d), lastImport = xs.map(l => /^import /.test(l)).lastIndexOf(true); xs.splice(lastImport + 1, 0, imp);
    const at = xs.findIndex(l => l.includes(`<${tag}`)); let view = at; while (view > 0 && !/^ {2}</.test(xs[view])) view--;
    xs.splice(view, 0, `  ${binding}`); setLines(d, xs.map(l => l.replaceAll(`<${tag}>`, `<${to}>`).replaceAll(`</${tag}>`, `</${to}>`)));
  });
  if (accepted("b02", d)) await runs("b02", d, f => /c3 dropped on doing/.test(f) && /To do \(0\)Doing \(2\)Draw mocksPlan sprintDone \(2\)Build boardWrite spec/.test(f));
}

// ---------------------------------------------------------------- b03: a markdown editor, its word count debounced
{
  const d = stage("b03");
  const first = said(d).ds.map(x => x.code);
  check("b03: refused as the review met it (IO_IN_REACTIVE on debounce)", JSON.stringify(first) === '["IO_IN_REACTIVE"]', first);
  // "…say so in rx-types/X.d.rx, `extend fn debounce instantiates`" — the spelling printed first, since what it answers is called
  pasteAll(d, "IO_IN_REACTIVE", (m, d) => { const f = /in (rx-types\/\S+?\.d\.rx)/.exec(m.msg)[1]; append(d, f, ticks(m.msg).find(t => t.startsWith("extend fn"))); });
  if (accepted("b03", d)) await runs("b03", d, f => /^8 wordsTitle Some bold text/m.test(f) && /eval "# Title\\n\\nSome \*\*bold\*\*/.test(f) && f.split("\n").at(-1) === "0 words");   // the count 300 ms behind, the draft kept across a reload
}

// ---------------------------------------------------------------- b04: presence over @solid-primitives/websocket
{
  const d = stage("b04");
  const first = said(d).ds.map(x => x.code);
  check("b04: refused as the review met it (WRITE_TO_NON_SOURCE through patch's draft)", first.includes("WRITE_TO_NON_SOURCE"), first);
  // "…`patch: handler (draft draft: S, msg: T) => void` (options's field) in its row, written whole in rx-types/X.d.rx (…) as
  // the draft has it but for that field": the draft's row, with that field as printed
  pasteAll(d, "WRITE_TO_NON_SOURCE", (m, d) => {
    const field = ticks(m.msg).find(t => /^\w+: handler \(/.test(t)), f = /written whole in (rx-types\/\S+?\.d\.rx)/.exec(m.msg)[1];
    const spec = f.slice("rx-types/".length, -".d.rx".length), fn = /given to (\w+)\(…\)/.exec(m.msg)[1];
    const draft = readFileSync(path.join(ws, "node_modules/.rx-types", `${spec}.d.rx`), "utf8").split("\n").find(l => l.startsWith(`export fn ${fn}`) || l.startsWith(`export fn ${fn}<`));
    const was = field.replace(/: handler \(/, ": (").replace(/\(draft /, "(");   // the field as the draft writes it
    if (!draft.includes(was)) throw new Error(`the draft's row has no ${was}`);
    append(d, f, draft.replace(was, field));
  });
  accepted("b04", d);
}

// ---------------------------------------------------------------- b06: a zoom listener given where the component is made
{
  const d = stage("b06");
  const first = said(d).ds.map(x => x.code);
  check("b06: refused as the review met it (REACTIVE_WRITE_IN_OWNED_SCOPE on the zoom listener)", JSON.stringify(first) === '["REACTIVE_WRITE_IN_OWNED_SCOPE"]', first);
  // "…`action handle(e: ZoomEvent) { … }`, with this closure's statements as its body, declared in the component, and
  // `handle` written where the closure is"
  pasteAll(d, "REACTIVE_WRITE_IN_OWNED_SCOPE", (m, d) => {
    const [head, name] = ticks(m.msg).filter(t => t.startsWith("action ") || /^\w+$/.test(t)).slice(-2), src = read(d, "main.rx");
    const params = /^action \w+\((.*)\) \{ … \}$/.exec(head)[1], open = src.indexOf(`(${params}) => {`);
    let depth = 0, i = src.indexOf("{", open + params.length + 2);
    for (let j = i; j < src.length; j++) { if (src[j] === "{") depth++; if (src[j] === "}" && --depth === 0) { i = j; break; } }
    const body = src.slice(src.indexOf("{", open + params.length + 2) + 1, i), lineStart = src.lastIndexOf("\n", open) + 1;
    write(d, "main.rx", src.slice(0, lineStart) + `  ${head.replace("{ … }", `{${body}}`)}\n` + src.slice(lineStart, open) + name + src.slice(i + 1));
  });
  if (accepted("b06", d)) await runs("b06", d, f => /zoom 2\.00 at -20/.test(f));
}

// ---------------------------------------------------------------- b07: a node graph on @dschz/solid-flow
{
  const d = stage("b07");
  const first = said(d).ds.map(x => x.code);
  check("b07: refused as the review met it (IO_IN_REACTIVE on the two stores)", JSON.stringify(first) === '["IO_IN_REACTIVE","IO_IN_REACTIVE"]', first);
  pasteAll(d, "IO_IN_REACTIVE", (m, d) => { const f = /in (rx-types\/\S+?\.d\.rx)/.exec(m.msg)[1]; append(d, f, ticks(m.msg).find(t => t.startsWith("extend fn"))); });
  if (accepted("b07", d)) await runs("b07", d, f => /1:Input \| 2:Default \| 5:Node 5 ; edges 1/.test(f));
}

// ---------------------------------------------------------------- b08: an install prompt and a notification
{
  const d = stage("b08");
  const first = said(d).ds.map(x => x.code);
  check("b08: refused since 2026-12-02 (the hook's onClose carries its word)", JSON.stringify(first) === '["REACTIVE_WRITE_IN_OWNED_SCOPE"]', first);
  pasteAll(d, "REACTIVE_WRITE_IN_OWNED_SCOPE", (m, d) => { const f = /in (rx-types\/\S+?\.d\.rx)/.exec(m.msg)[1]; append(d, f, ticks(m.msg).find(t => t.startsWith("extend fn"))); });
  if (accepted("b08", d)) await runs("b08", d, f => /closed/.test(f));
}

// ---------------------------------------------------------------- b09: a sign-up wizard on @formisch/solid and valibot
{
  const d = stage("b09");
  const first = said(d).ds.map(x => x.code);
  check("b09: refused as the review met it (PARSE on `import * as v`)", first.includes("PARSE"), first);
  // PARSE: "…`import { object, pipe, … } from "valibot"`" — the names the module reads off the namespace
  pasteAll(d, "PARSE", (m, d) => {
    const imp = ticks(m.msg).find(t => /^import \{.*\} from "/.test(t)), from = /from "([^"]+)"/.exec(imp)[1];
    const src = read(d, "main.rx"), ns = new RegExp(`^import \\* as (\\w+) from "${from}"$`, "m").exec(src)[1];
    // (the cold start's U1: a member the module declares too is imported under another name, `email as vEmail`, and called so)
    let out = src.replace(new RegExp(`^import \\* as ${ns} from "${from}"$`, "m"), imp);
    for (const [, name, alias] of imp.matchAll(/(\w+) as (\w+)/g)) out = out.replaceAll(`${ns}.${name}(`, `${alias}(`);
    write(d, "main.rx", out.replaceAll(`${ns}.`, ""));
  });
  const io = said(d).ds.filter(x => x.code === "IO_IN_REACTIVE");
  check("b09: …then IO_IN_REACTIVE on valibot's builders, createForm and getInput, and no SNAPSHOT_KEPT on the form's seed (a cascade of createForm's)", io.length > 0 && !said(d).ds.some(x => x.code === "SNAPSHOT_KEPT"), said(d).ds.map(x => x.code));
  // the spelling each message prints first: `import pure { … }` (at the import that names the callee), or an `extend` row
  pasteAll(d, "IO_IN_REACTIVE", (m, d) => {
    const fn = /^(\w+)\(…\)/.exec(m.msg)[1], first = ticks(m.msg).find(t => t.startsWith("import pure") || t.startsWith("extend fn"));
    if (first.startsWith("extend fn")) { append(d, /in (rx-types\/\S+?\.d\.rx)/.exec(m.msg)[1], first); return; }
    // (an entry is the name or `name as alias` — the cold start's U1: `email as vEmail`, the name the call is written with)
    const own = e => e.split(/\s+as\s+/).pop() === fn;
    const xs = lines(d), at = xs.findIndex(l => /^import \{/.test(l) && /^import \{(.*)\} from/.exec(l)[1].split(",").some(e => own(e.trim())));
    const [, names, from] = /^import \{(.*)\} from (".*")$/.exec(xs[at]), entries = names.split(",").map(s => s.trim()).filter(Boolean), rest = entries.filter(n => !own(n)), entry = entries.find(own);
    const pure = xs.findIndex(l => l.startsWith("import pure {") && l.endsWith(` from ${from}`));
    // (since 2026-12-03 the message prints the import whole, as the program writes it: `import pure { getInput } from "…"`)
    if (pure >= 0) xs[pure] = xs[pure].replace(/\}/, `, ${entry} }`); else xs.splice(at, 0, first);
    const at2 = xs.findIndex(l => /^import \{/.test(l) && l.endsWith(` from ${from}`)); if (rest.length) xs[at2] = `import { ${rest.join(", ")} } from ${from}`; else xs.splice(at2, 1);
    setLines(d, xs);
  }, 20);
  if (accepted("b09", d)) await runs("b09", d, f => /Welcome, Ada/.test(f) && /ada@example\.com/.test(f));
}

// ---------------------------------------------------------------- b11: settings kept with @solid-primitives/storage
{
  const d = stage("b11");
  const first = said(d).ds.map(x => x.code);
  check("b11: refused as the review met it (IO_IN_REACTIVE on the app's own helper)", first.includes("IO_IN_REACTIVE"), first);
  // "…`npx rx-declare ./prefs.js --out ./prefs.d.rx` drafts it…; there, a part … is `ref` (`[ref T, (v: T) => void]`, …) and
  // called where the component is made, as here, the row needs no word: `export fn persisted` is io…" (until 2026-12-01 it
  // said `export pure fn`, which is false of a primitive that makes a signal: MO-15d told it on b11m)
  pasteAll(d, "IO_IN_REACTIVE", (m, d) => {
    const t = ticks(m.msg), [, js, out] = /^npx rx-declare (\S+) --out (\S+)$/.exec(t.find(x => x.startsWith("npx rx-declare")));
    const r = spawnSync(process.execPath, [path.join(repo, "tooling/rx-language-server/bin/declare.js"), js, "--out", out], { cwd: d, encoding: "utf8" });
    if (r.status !== 0) throw new Error(`rx-declare: ${r.stderr}`);
    const tuple = t.find(x => x.startsWith("[ref ")), fn = /^(\w+)\(…\)/.exec(m.msg)[1];
    const row = t.find(x => new RegExp(`^export (?:pure )?fn ${fn}$`).test(x));
    write(d, out, read(d, out).split("\n").map(l => l.startsWith(`export fn ${fn}`) ? l.replace(`export fn ${fn}`, row).replace(/\[\(\) => T, \(v: T\) => void\]/, tuple) : l).join("\n"));
  });
  if (accepted("b11", d)) await runs("b11", d, f => /theme dark · 20px · fr · emails off/.test(f));
}

// ---------------------------------------------------------------- b13: uploads with @solid-primitives/upload
{
  const d = stage("b13");
  // (a `ref` field read in an action is its value to TypeScript too: no message to paste.) Round C1 (06 AC-1h, after an
  // \`await\`): \`sent := sent + len(r)\` after the upload is STALE_NEXT_READ — two quick clicks would count one batch —
  // and the functional write it prints is pasted
  const first = said(d).ds.map(x => x.code);
  check("b13: refused as round C1 has it (STALE_NEXT_READ on a count read after the await)", first.includes("STALE_NEXT_READ"), first);
  pasteAll(d, "STALE_NEXT_READ", (m, d) => { const fix = ticks(m.msg).find(t => /^sent := v => /.test(t)); if (!fix) throw new Error("no functional write printed"); { const s = read(d, m.file); if (!s.includes("sent := sent + len(r)")) throw new Error("no such write"); write(d, m.file, s.replace("sent := sent + len(r)", fix)); } });
  if (accepted("b13", d)) await runs("b13", d, f => /1 files, 11 B/.test(f) && /sent 2/.test(f));
}

}

// ---------------------------------------------------------------- the generic set (compiler/test/pasted-cases.mjs)
// Minimal programs, none a review's app: each code that prints a spelling, in the places its spelling depends on. A
// spelling is applied by what the message says alone — the text in its backticks, the file it names — by the appliers
// below, one a kind of way through; a message whose spelling an applier cannot find fails as "prints no spelling".
{
  const { inventory, CASES, GUIDE, OPEN, TSCONFIG_TEXT, TSCONFIG_GUIDE } = await import("./pasted-cases.mjs");
  const { APPLY } = appliers({ repo, ws });
  // (the codes a step pastes the spelling of: the case's own, and those its paste leads to, which are the declaration's)
  const FAMILY = new Set(["IO_IN_REACTIVE", "IO_IN_FN", "EFFECT_WRITES_OWN_SOURCE", "REACTIVE_WRITE_IN_OWNED_SCOPE", "UNBOUND", "IMPORT_ROW_MISMATCH", "ACTION_CALLED_IN_OWNED_SCOPE", "ALIASED_STATE"]);
  const covered = new Set();
  for (const c of CASES.filter(c => !process.env.PASTED_ONLY || c.name.includes(process.env.PASTED_ONLY))) {
    const d = path.join(root, "gen", c.name.replace(/\//g, "--")); mkdirSync(d, { recursive: true });
    for (const [f, s] of Object.entries({ "tsconfig.json": TSCONFIG_TEXT, ...c.files })) write(d, f, s);
    if (c.steps) write(d, "steps.json", JSON.stringify(c.steps));
    const first = said(d).ds.map(x => x.code);
    if (!check(`${c.name}: refused with ${c.code} at its first pass`, first.includes(c.code), first)) continue;
    const st = {}; let ok = true;
    for (const how of c.take) {
      const ds = said(d).ds.filter(x => FAMILY.has(x.code) && !/^TS/.test(x.code)), m = ds[0];
      if (!m && how !== "hand") { ok = check(`${c.name}: a message to paste "${how}" from`, false, said(d).out); break; }
      try { APPLY[how](m, d, st); } catch (e) { ok = check(`${c.name}: ${m?.code ?? "rx-declare"} prints a spelling to paste (${how})`, false, `${e.message} — the message: ${m?.msg ?? st.declared?.stderr}`); break; }
    }
    if (!ok) continue;
    if (accepted(c.name, d)) { covered.add(c.code); if (c.want) await runs(c.name, d, f => c.want.test(f.split("\n").at(-1))); }
  }
  // the respellings: each guide `before` program GUIDE names, pasted by its code's spelling until accepted
  const befores = []; { let code; const gl = readFileSync(path.join(repo, "guide/diagnostics.md"), "utf8").split("\n");
    for (let i = 0; i < gl.length; i++) { const h = /^### ([A-Z_]+)/.exec(gl[i]); if (h) code = h[1]; if (/^```rx before/.test(gl[i])) { let j = i + 1; const b = []; while (!/^```/.test(gl[j])) b.push(gl[j++]); befores.push({ code, src: b.join("\n") + "\n" }); } } }
  for (const g of GUIDE.filter(g => !g.open && (!process.env.PASTED_ONLY || `guide/${g.code}/${g.k}`.includes(process.env.PASTED_ONLY)))) {
    const name = `guide/${g.code}/${g.k}`, b = befores[g.k];
    if (!check(`${name}: the guide's before program is ${g.code}'s`, b?.code === g.code, b?.code)) continue;
    const d = path.join(root, "gen", name.replace(/\//g, "--")); mkdirSync(d, { recursive: true });
    // a fence that holds its modules (`-- module: ./x.d.rx`, then `-- main`), as the crate's diagnostics_page.rs reads one
    const mods = {}; let main = "", at = null;
    for (const l of b.src.split("\n")) { const m = /^-- module: (.+)$/.exec(l); if (m) { at = m[1].trim().replace(/^\.\//, ""); mods[at] = ""; continue; } if (l === "-- main") { at = null; continue; } if (at) mods[at] += l + "\n"; else main += l + "\n"; }
    for (const [f, s] of Object.entries({ "tsconfig.json": TSCONFIG_GUIDE, ...(g.files ?? {}), ...mods, "main.rx": main.replace(/\n$/, "") })) write(d, f, s);
    const first = said(d).ds.map(x => x.code);
    if (!check(`${name}: refused with ${g.code} at its first pass`, first.includes(g.code), first)) continue;
    const ok = pasteAll(d, g.code, (m, d) => { const t = ticks(m.msg); write(d, m.file, g.paste(m, read(d, m.file), t)); }, 4);
    if (ok && accepted(name, d)) covered.add(g.code);
    else if (!ok) check(`${name}: pasted as printed, ${g.code} is gone`, false, said(d).out.slice(0, 900));
  }
  // the inventory: each code a message prints a spelling for has a case here or in the apps above, or is OPEN
  const APPS = ["SNAPSHOT_ARGUMENT", "REACTIVE_WRITE_IN_OWNED_SCOPE", "UNKNOWN_COMPONENT", "IO_IN_REACTIVE", "WRITE_TO_NON_SOURCE", "PARSE"];
  const inv = inventory(repo), spelled = inv.filter(x => x.spells), has = covered;
  const cases = new Set([...has, ...APPS]);
  if (!process.env.PASTED_ONLY) {
    const missing = spelled.filter(x => !cases.has(x.code) && !OPEN.has(x.code)).map(x => x.code), stale = [...OPEN.keys()].filter(k => cases.has(k));
    console.log(`inventory: ${inv.length} codes, ${spelled.length} print a spelling; ${spelled.filter(x => cases.has(x.code)).length} have a paste case that passes (the review's apps: ${APPS.length}; this set: ${spelled.filter(x => has.has(x.code)).length}), ${spelled.filter(x => OPEN.has(x.code)).length} open`);
    check("every code that prints a spelling has a paste case, or is listed open with why (pasted-cases.mjs OPEN)", !missing.length, missing);
    check("no code listed open has a case (take it off OPEN)", !stale.length, stale);
  }
}

// ---------------------------------------------------------------- the development guard's own printed fix (honest words, part A)
// The lend guard (09 MO-10i) refuses a JS fn that changes what it was lent and prints the write to make instead,
// `let v = [...xs]; f(v); xs := v`. Until 2026-12-01 the guard refused that very write in development (the local was
// a value made from the state, kind "e"), and in production a list of rows came back unchanged. Here the message is
// taken from the page as the development build throws it, its spelling put in place of the call (`xs` is the
// argument the call was given, the callee is the message's), and the program run again in both builds.
if (!process.env.PASTED_ONLY || "guard-fix".includes(process.env.PASTED_ONLY)) {
  const d = path.join(root, "gen", "guard-fix"); mkdirSync(d, { recursive: true });
  write(d, "tsconfig.json", (await import("./pasted-cases.mjs")).TSCONFIG_TEXT);
  write(d, "h.js", "export const pushTo = (xs) => { xs.push(typeof xs[0] === \"string\" ? \"x\" : { n: 9 }); return xs.length }\n");
  write(d, "h.d.ts", "export declare const pushTo: (xs: any[]) => number;\n");
  write(d, "h.d.rx", "export fn pushTo(xs: any[]): number\n");
  write(d, "main.rx", [
    "import { pushTo } from \"./h.js\"",
    "export default component App() {",
    "  source names: string[] := [\"b\", \"a\"]",
    "  source rows: { n: number }[] := [{ n: 1 }]",
    "  <div class=\"out\">",
    "    <button class=\"a\" onClick={() => { pushTo(names) }}>a</button>",
    "    <button class=\"b\" onClick={() => { pushTo(rows) }}>b</button>",
    "    <p>{names.join(\",\")} | {rows.map((r) => r.n).join(\",\")}</p>",
    "  </div>",
    "}",
    ""].join("\n"));
  const steps = [{ click: ".a" }, { click: ".b" }];
  write(d, "steps.json", JSON.stringify(steps));
  // the development build, as written: each click is the guard's error; its message, whole, from the page
  const h = new Runner(d, "main.rx", undefined, { production: false }), msgs = [];
  try { const page = await h.open(await h.serve()); page.on("pageerror", e => msgs.push(String(e.message ?? e))); await sleep(400); await play(h, page, steps); }
  catch (e) { msgs.push(`run threw: ${e.message}`); }
  await h.close().catch(() => {});
  const fix = msgs.map(m => ({ m, t: ticks(m).find(t => /^let v = .*; \w+\(v\); xs := v$/.test(t)) })).filter(x => x.t);
  if (check("guard-fix: the development build refuses pushTo(names) and pushTo(rows), and prints the write to make", fix.length === 2, { msgs, problems: h.problems })) {
    const xs = lines(d);
    for (const [arg, { t }] of [["names", fix[0]], ["rows", fix[1]]]) { const at = xs.findIndex(l => l.includes(`pushTo(${arg})`)), callee = /; (\w+)\(v\);/.exec(t)[1]; xs[at] = xs[at].replace(`${callee}(${arg})`, t.replaceAll("xs", arg)); }
    setLines(d, xs);
    if (accepted("guard-fix", d)) await runs("guard-fix", d, f => /^abb,a,x \| 1,9$/.test(f.split("\n").at(-1)));
  }
}

rmSync(root, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
