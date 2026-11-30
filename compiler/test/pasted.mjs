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
    write(d, "main.rx", src.replace(new RegExp(`^import \\* as ${ns} from "${from}"$`, "m"), imp).replaceAll(`${ns}.`, ""));
  });
  const io = said(d).ds.filter(x => x.code === "IO_IN_REACTIVE");
  check("b09: …then IO_IN_REACTIVE on valibot's builders, createForm and getInput, and no SNAPSHOT_KEPT on the form's seed (a cascade of createForm's)", io.length > 0 && !said(d).ds.some(x => x.code === "SNAPSHOT_KEPT"), said(d).ds.map(x => x.code));
  // the spelling each message prints first: `import pure { … }` (at the import that names the callee), or an `extend` row
  pasteAll(d, "IO_IN_REACTIVE", (m, d) => {
    const fn = /^(\w+)\(…\)/.exec(m.msg)[1], first = ticks(m.msg).find(t => t.startsWith("import pure") || t.startsWith("extend fn"));
    if (first.startsWith("extend fn")) { append(d, /in (rx-types\/\S+?\.d\.rx)/.exec(m.msg)[1], first); return; }
    const xs = lines(d), at = xs.findIndex(l => /^import \{/.test(l) && new RegExp(`[{,]\\s*${fn}\\s*[,}]`).test(l));
    const [, names, from] = /^import \{(.*)\} from (".*")$/.exec(xs[at]), rest = names.split(",").map(s => s.trim()).filter(n => n && n !== fn);
    const pure = xs.findIndex(l => l.startsWith("import pure {") && l.endsWith(` from ${from}`));
    // (since 2026-12-03 the message prints the import whole, as the program writes it: `import pure { getInput } from "…"`)
    if (pure >= 0) xs[pure] = xs[pure].replace(/\}/, `, ${fn} }`); else xs.splice(at, 0, first);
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
  // the row is `export pure fn` if calling it writes nothing"
  pasteAll(d, "IO_IN_REACTIVE", (m, d) => {
    const t = ticks(m.msg), [, js, out] = /^npx rx-declare (\S+) --out (\S+)$/.exec(t.find(x => x.startsWith("npx rx-declare")));
    const r = spawnSync(process.execPath, [path.join(repo, "tooling/rx-language-server/bin/declare.js"), js, "--out", out], { cwd: d, encoding: "utf8" });
    if (r.status !== 0) throw new Error(`rx-declare: ${r.stderr}`);
    const tuple = t.find(x => x.startsWith("[ref ")), fn = /^(\w+)\(…\)/.exec(m.msg)[1];
    write(d, out, read(d, out).split("\n").map(l => l.startsWith(`export fn ${fn}`) ? l.replace(`export fn ${fn}`, `export pure fn ${fn}`).replace(/\[\(\) => T, \(v: T\) => void\]/, tuple) : l).join("\n"));
  });
  if (accepted("b11", d)) await runs("b11", d, f => /theme dark · 20px · fr · emails off/.test(f));
}

// ---------------------------------------------------------------- b13: uploads with @solid-primitives/upload
{
  const d = stage("b13");
  // (a `ref` field read in an action is its value to TypeScript too: no message to paste)
  if (accepted("b13 (nothing to paste)", d)) await runs("b13", d, f => /1 files, 11 B/.test(f) && /sent 2/.test(f));
}

}

// ---------------------------------------------------------------- the generic set (compiler/test/pasted-cases.mjs)
// Minimal programs, none a review's app: each code that prints a spelling, in the places its spelling depends on. A
// spelling is applied by what the message says alone — the text in its backticks, the file it names — by the appliers
// below, one a kind of way through; a message whose spelling an applier cannot find fails as "prints no spelling".
{
  const { inventory, CASES, GUIDE, OPEN, TSCONFIG_TEXT, TSCONFIG_GUIDE } = await import("./pasted-cases.mjs");
  const declareJs = path.join(repo, "tooling/rx-language-server/bin/declare.js");
  /** The file a message names for a spelling: the last `in <file>.d.rx` (a row's), or the one after `written in`. */
  const named = (msg, re) => { const all = [...msg.matchAll(re)].map(m => m[1].replace(/[,.;:)]+$/, "")); if (!all.length) throw new Error(`no file named (${re})`); return all.at(-1); };
  const ROWFILE = /\b(?:written )?in ((?:\.\/|rx-types\/)[^\s`,;()]+?\.d\.rx)\b/g;
  const tick = (msg, re, what) => { const t = ticks(msg).find(x => re.test(x)); if (!t) throw new Error(`no ${what} in its backticks`); return t; };
  const APPLY = {
    /** `import pure { a as b } from "m"` / `import pure X from "m"`: in place of the name in the import that names it */
    import(m, d) {
      const t = tick(m.msg, /^import pure /, "`import pure …`"), from = /from ("[^"]+")$/.exec(t)[1], def = /^import pure ([\w$]+) from /.exec(t)?.[1];
      const spec = def ? undefined : /^import pure \{ (.+) \} from /.exec(t)[1], alias = def ?? spec.split(" as ").pop();
      const f = m.file, xs = lines(d, f), at = xs.findIndex(l => !l.startsWith("import pure") && l.startsWith("import ") && l.endsWith(` from ${from}`) && new RegExp(`(^import |[{,]\\s*)(?:[\\w$]+ as )?${alias}\\b`).test(l));
      if (at < 0) throw new Error(`no import of ${alias} from ${from}`);
      if (def) xs[at] = t;
      else {
        const names = /\{(.*)\}/.exec(xs[at])[1].split(",").map(x => x.trim()).filter(x => x && x.split(" as ").pop() !== alias);
        const pure = xs.findIndex(l => l.startsWith("import pure {") && l.endsWith(` from ${from}`));
        if (pure >= 0) xs[pure] = xs[pure].replace(/\s*\}/, `, ${spec} }`);
        if (names.length) xs[at] = `import { ${names.join(", ")} } from ${from}`; else xs.splice(at, 1);
        if (pure < 0) xs.splice(Math.max(0, at), 0, t);
      }
      setLines(d, xs, f);
    },
    /** `extend …` in rx-types/<spec>.d.rx: a row added over the draft */
    extend(m, d) { append(d, named(m.msg, /in (rx-types\/[^\s`,;()]+?\.d\.rx)/g), tick(m.msg, /^extend (?!.*\binstantiates$)/, "`extend …` row")); },
    "extend-instantiates"(m, d) { append(d, named(m.msg, /in (rx-types\/[^\s`,;()]+?\.d\.rx)/g), tick(m.msg, /^extend .*\binstantiates$/, "`extend … instantiates` row")); },
    /** a word put in the `extend` row the project's declaration has already (`extend pure fn f`, `… instantiates`) */
    "extend-word"(m, d) {
      const f = named(m.msg, /in (rx-types\/[^\s`,;()]+?\.d\.rx)/g), inst = ticks(m.msg).find(x => /^extend .*\(…\) instantiates$/.test(x)), pure = ticks(m.msg).find(x => /^extend pure (?:fn|class) [\w$.]+$/.test(x));
      const t = inst ?? pure; if (!t) throw new Error("no word for the `extend` row in its backticks");
      const [, kind, name] = /^extend (?:pure )?(fn|class) ([\w$.]+)/.exec(t), xs = lines(d, f), k = xs.findIndex(l => new RegExp(`^extend (?:pure )?${kind} ${name.replace(/[.$]/g, "\\$&")}\\b`).test(l));
      if (k < 0) throw new Error(`${f} has no \`extend ${kind} ${name}\` row`);
      xs[k] = inst ? `${xs[k]} instantiates` : xs[k].replace(/^extend /, "extend pure "); setLines(d, xs, f);
    },
    /** `(cb: handler)` after `extend fn name`, in the project's `extend` row: its parameters' words, written there */
    "extend-params"(m, d) {
      const p = tick(m.msg, /^\(.*\)$/, "`(… : handler)`"), [, kind, name] = /\(…\)` after `extend (fn|class) ([\w$.]+)`|`\(.*\)` after `extend (fn|class) ([\w$.]+)`/.exec(m.msg)?.slice(2) ?? [];
      const f = named(m.msg, /in (rx-types\/[^\s`,;()]+?\.d\.rx)/g), xs = lines(d, f);
      if (!kind) throw new Error("no `after extend …` row named");
      const k = xs.findIndex(l => new RegExp(`^extend (?:pure )?${kind} ${name.replace(/[.$]/g, "\\$&")}(?![\\w$(])`).test(l));
      if (k < 0) throw new Error(`${f} has no \`extend ${kind} ${name}\` row without parameters`);
      xs[k] = xs[k].replace(new RegExp(`^(extend (?:pure )?${kind} ${name.replace(/[.$]/g, "\\$&")})`), `$1${p}`); setLines(d, xs, f);
    },
    /** `export pure fn name` written in <file>: the row's own word changed where it is */
    row(m, d) {
      const t = tick(m.msg, /^export pure (?:fn|class) [\w$.]+$/, "`export pure fn …`"), [, kind, name] = /^export pure (fn|class) ([\w$.]+)$/.exec(t), f = named(m.msg, ROWFILE);
      const src = read(d, f), re = new RegExp(`^export (${kind}) ${name.replace(/[.$]/g, "\\$&")}\\b`, "m");
      if (!re.test(src)) throw new Error(`${f} has no row \`export ${kind} ${name}\``);
      write(d, f, src.replace(re, `export pure $1 ${name}`));
    },
    /** `npx rx-declare <module> --out <file>`, as printed; where it cannot draft, what it says is the next message */
    command(m, d, st) {
      const [, spec, out] = /^npx rx-declare (\S+) --out (\S+)$/.exec(tick(m.msg, /^npx rx-declare /, "`npx rx-declare …` command"));
      const r = spawnSync(process.execPath, [declareJs, spec, "--out", out], { cwd: d, encoding: "utf8" });
      st.declared = { status: r.status, stderr: r.stderr, out };
    },
    /** what rx-declare said where it could not draft: the rows it prints, written by hand in the file it names */
    hand(m, d, st) {
      const said = st.declared?.stderr ?? ""; if (!st.declared || st.declared.status === 0) throw new Error("rx-declare drafted: no rows to write by hand");
      const f = named(said, /write (\S+?\.d\.rx) by hand/g), rows = ticks(said).filter(x => /^export (?:fn|class) [\w$]+\(/.test(x));
      if (!rows.length) throw new Error(`rx-declare printed no rows: ${said}`);
      write(d, f, rows.join("\n") + "\n");
      return "keep";   // (the step is the command's: no message of the program's is pasted)
    },
    /** `name: handler T` (a parameter, a field, an index signature `[key: string]`) in the row, in <file>: the word put there */
    member(m, d) {
      const t = tick(m.msg, /^(?:\[[^\]]*\]|[\w$]+\??): handler /, "`… : handler …`"), f = named(m.msg, ROWFILE), was = t.replace(/: handler /, ": ");
      const src = read(d, f); if (!src.includes(was)) throw new Error(`${f} has no \`${was}\``);
      write(d, f, src.replace(was, t));
    },
    /** `callback: handler (…) => …`, before `...args` in the row, in <file>: a parameter written at its place */
    before(m, d) {
      const t = tick(m.msg, /(?:^|, )callback: handler /, "`callback: handler …`"), at = /before `([^`]+)` in /.exec(m.msg)?.[1], f = named(m.msg, ROWFILE);
      const fn = /before `[^`]+` in ([\w$.]+)'s row/.exec(m.msg)?.[1]; if (!at || !fn) throw new Error("no `before …` place in a row");
      const xs = lines(d, f), k = xs.findIndex(l => new RegExp(`^export (?:pure )?(?:fn|class) ${fn.replace(/[.$]/g, "\\$&")}\\(`).test(l) && l.includes(`${at}:`));
      if (k < 0) throw new Error(`${f} has no row of ${fn} with ${at}`);
      xs[k] = xs[k].replace(`${at}:`, `${t}, ${at}:`); setLines(d, xs, f);
    },
    /** the factory a `new` the language does not make is written in: the module, its row, the import, the call */
    factory(m, d) {
      const js = tick(m.msg, /^export const [\w$]+ = /, "factory"), mk = /^export const ([\w$]+)/.exec(js)[1];
      const row = tick(m.msg, new RegExp(`^export fn ${mk}\\(`), "factory's row"), imp = tick(m.msg, new RegExp(`^import \\{ ${mk} \\}`), "factory's import");
      const jsFile = named(m.msg, /in (\.\/[^\s`,;()]+?\.js)\b/g), rowFile = named(m.msg, ROWFILE), [, cls] = /^new ([\w$.]+)\(…\)/.exec(m.msg);
      append(d, jsFile, js); append(d, rowFile, row);
      const xs = lines(d, m.file), last = xs.map(l => /^import /.test(l)).lastIndexOf(true); xs.splice(last + 1, 0, imp);
      setLines(d, xs.map(l => l.replaceAll(`new ${cls}(`, `${mk}(`)), m.file);
    },
  };
  // (the codes a step pastes the spelling of: the case's own, and those its paste leads to, which are the declaration's)
  const FAMILY = new Set(["IO_IN_REACTIVE", "IO_IN_FN", "EFFECT_WRITES_OWN_SOURCE", "REACTIVE_WRITE_IN_OWNED_SCOPE", "UNBOUND", "IMPORT_ROW_MISMATCH"]);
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
    for (const [f, s] of Object.entries({ "tsconfig.json": TSCONFIG_GUIDE, ...(g.files ?? {}), "main.rx": b.src })) write(d, f, s);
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

rmSync(root, { recursive: true, force: true });
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
