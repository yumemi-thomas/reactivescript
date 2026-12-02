// CP-5: the Rust crate (compiler/) against ref/ on every program the scenarios and examples hold. For each program both
// sides load the modules, parse, check, print signatures and build the resolved model (CP-6); the two must agree exactly.
// With --lower (CP-1): every program the checker accepts is also compiled by both — ref/compile/emit.ts then Solid's
// transform(), the crate's emit.rs then compile_program() — for the universal, dom and ssr targets and a client-only dom
// build (spa, 08 CN-3d: no hydration), with a scenario table's
// handler rows as compile/run.ts passes them; the modules must agree (comments dropped, both printed by oxc, which keeps the pure annotations), and the
// crate's source maps onto .rx must hold (checkMap, CP-1c).
// With --project (TY-1c, CP-8): every program the checker accepts is projected to TSX by both — types/project.ts and the
// crate's project.rs — and the files must be the same text, line for line; each of the crate's mappings must join the same
// text on both sides, and be the occurrence the syntax tree says it is (project.rs names_misplaced: in the node it is the
// text of, in no node within it — a parameter's mapping is not on a read of it in the body).
// With --lower --dev (14 DEV-1): the same, as development builds: every source's key and shape must agree too.
// With --spa (08 CN-3d): every program is checked as a client-only build, on both sides.
// With --whole-program (E-5a): every program is checked as the whole program, on both sides.
// With --text, over the same programs with characters of several bytes in them, and broken ones (below).
// Usage: node --experimental-strip-types ref/crate.ts [--lower|--project|--spa|--whole-program] [--text] [filter]     (builds compiler/ with cargo first; VERBOSE=1 lists each;
//        DUMP=dir writes the first differing module of a failure, both sides, to dir/{ref,crate}.<target>.js;
//        LOWER_OUT=file appends every module the crate printed, normalized, a JSON line each: two trees' outputs compared;
//        LOWER_OUT_RAW=file the same of ref/compile/emit.ts's modules before Solid's compiler)
import { closeSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, existsSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { parseScenario } from "./src/scenario.ts";
import { loadModules, joinPath } from "./src/modules.ts";
import { checkModules } from "./src/check.ts";
import { printSignature } from "./src/signature.ts";

const root = fileURLToPath(new URL("..", import.meta.url));
const lowerMode = process.argv.includes("--lower");
const projectMode = process.argv.includes("--project");
const spaMode = process.argv.includes("--spa");
const textMode = process.argv.includes("--text");
const devMode = process.argv.includes("--dev");   // 14 DEV-1: with --lower, development builds (each source under its key and shape)
const wholeMode = process.argv.includes("--whole-program");   // E-5a: every program checked as the whole program, on both sides   // 08 CN-3d: every program checked as a client-only build, on both sides
const filter = process.argv.slice(2).find(a => !a.startsWith("--"));
const verbose = !!process.env.VERBOSE;
type Req = { id: string; entry: string; files: Record<string, string>; extra?: string[]; spa?: boolean; whole?: boolean; hosts?: string[]; conformance: boolean };   // conformance: a scenario's program (CP-4c); an example is an app's   // spa: 08 CN-3d
const reqs: Req[] = [];

/** A program: its entry and every file the loader reads for it (MO-8 `.d.rx`, MO-9 signatures, imported modules). */
function add(id: string, entry: string, read: (p: string) => string | undefined, extra?: string[], spa?: boolean, whole?: boolean, hosts?: string[], conformance = true) {
  if (filter && !id.includes(filter)) return;
  const files: Record<string, string> = {};
  const rec = (p: string) => { const s = read(p); if (s !== undefined) files[p] = s; return s; };
  try { loadModules(entry, rec, conformance); } catch { /* the files read up to the error are what both sides see */ }
  reqs.push({ id, entry, files, conformance, ...(extra ? { extra } : {}), ...(spa || spaMode ? { spa: true } : {}), ...(whole || wholeMode ? { whole: true } : {}), ...(hosts?.length ? { hosts: hosts.map(h => joinPath(entry, h)) } : {}) });
}
const disk = (p: string) => existsSync(p) && statSync(p).isFile() ? readFileSync(p, "utf8") : undefined;

const sdir = join(root, "scenarios");
for (const f of readdirSync(sdir).filter(f => f.endsWith(".md") && f !== "TEMPLATE.md").sort()) {
  const sc = parseScenario(f.replace(/\.md$/, ""), readFileSync(join(sdir, f), "utf8"), sdir);
  const read = (src: string) => (p: string) => p === sc.entry ? src : sc.modules.get(p) ?? disk(p);
  if (lowerMode) {                                                     // what compile/run.ts compiles: each table, with its handler rows
    const base = sc.tables.find(t => t.title === "Frames");
    for (const t of sc.tables) {
      let rows = t.rows;
      if (t !== base && base && rows.length && rows[0].instant > 0) rows = [...base.rows.filter(r => r.instant < rows[0].instant), ...rows];
      add(`${sc.name} ${t.title}`, sc.entry, read(t.program ?? sc.program), rows.filter(r => r.action.startsWith("handler")).map(r => r.action.slice(7)));
    }
    if (!sc.tables.length && sc.program) add(`${sc.name} Program`, sc.entry, read(sc.program), []);
    sc.accepted.forEach((a, i) => add(`${sc.name} accept #${i}`, sc.entry, read(a.program), []));
    continue;
  }
  if (sc.program) add(`${sc.name} Program`, sc.entry, read(sc.program));
  for (const t of sc.tables) if (t.program) add(`${sc.name} ${t.title}`, sc.entry, read(t.program));
  sc.rejected.forEach((r, i) => add(`${sc.name} ${r.types ? "types" : r.warn ? "warn" : "reject"}(${r.rule}) #${i}`, sc.entry, read(r.program), undefined, r.spa, r.whole, r.hosts, !r.app));
  sc.accepted.forEach((a, i) => add(`${sc.name} accept${a.whole ? "(whole-program)" : ""} #${i}`, sc.entry, read(a.program), undefined, false, a.whole));
}
const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(join(d, e.name)) : e.name.endsWith(".rx") && !e.name.endsWith(".d.rx") ? [join(d, e.name)] : []);
for (const f of walk(join(root, "examples")).sort()) add(`examples/${f.slice(join(root, "examples").length + 1)}`, f, disk, lowerMode ? [] : undefined, false, false, undefined, false);

/** The crate's answer to a request of megabytes: its input is a file and not a pipe, where Node's synchronous spawn has been seen
 *  to wait for ever (macOS: the pipe's other end never found writable). */
function rxc(command: string, request: string): string {
  const dir = mkdtempSync(join(tmpdir(), "rx-crate-")); const fd = (writeFileSync(join(dir, "in"), request), openSync(join(dir, "in"), "r"));
  try { return execFileSync(join(root, `compiler/target/${process.env.RX_PROFILE ?? "release"}/rxc`), [command], { stdio: [fd, "pipe", "inherit"], maxBuffer: 1 << 30 }).toString(); }
  finally { closeSync(fd); rmSync(dir, { recursive: true, force: true }); }
}
const plain = (x: unknown) => JSON.parse(JSON.stringify(x, (_k, v) => v instanceof Map ? Object.fromEntries(v) : v instanceof Set ? [...v] : typeof v === "bigint" ? { bigint: String(v) } : v));   // 07 §3b: a BigInt as the crate writes it
function refOf(r: Req) {
  const read = (p: string) => r.files[p];
  let set; try { set = loadModules(r.entry, read, r.conformance); } catch (e) { return { error: (e as Error).message }; }
  let checked; try { checked = checkModules(set, !!r.spa, !!r.whole, r.hosts ?? []); } catch (e) { return { throws: (e as Error).message }; }
  return plain({
    order: set.order,
    asts: Object.fromEntries(set.order.map(p => [p, set.programs.get(p)])),
    diags: checked.diags,
    advice: checked.advice,
    sigs: Object.fromEntries(set.order.map(p => [p, printSignature(checked.sigs.get(p)!)])),
    models: Object.fromEntries(checked.models),
  });
}
/** The first place two JSON values differ, as a path. */
// --text, CP-8h: a program read with a leading byte-order mark, or with lone `\r` line ends, is the program read without:
// the same tree with the same lines, the same diagnostics on the same lines (what both sides agreed on, held against the
// (wide) program both agreed on); one that starts with a line comment ended by a lone `\r` is (cr) a line further down.
const seen = new Map<string, any>();
function sameAs(id: string, have: any, pick: (x: any) => any = x => x, entry?: string): string | null {
  seen.set(id, have);
  const m = / \((bom|cr|cr comment)\)$/.exec(id); if (!m) return null;
  const base = seen.get(id.slice(0, m.index) + (m[1] === "cr comment" ? " (cr)" : " (wide)")); if (base === undefined) return null;
  const down = (x: any): any => Array.isArray(x) ? x.map(down) : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, k === "line" && typeof v === "number" && v > 0 ? v - 1 : down(v)])) : typeof x === "string" ? x.replace(/\bline (\d+)/g, (_, n) => `line ${n - 1}`) : x;
  // (cr comment): the entry module, and what is said about it, a line down; with no entry named, only (bom) and (cr)
  if (m[1] === "cr comment" && entry === undefined) return null;
  const own = (x: any) => m[1] !== "cr comment" ? pick(x) : { error: typeof x.error === "string" && !x.error.startsWith("line ") && !x.error.startsWith(entry!) ? undefined : x.error, ast: x.asts?.[entry!], diags: (x.diags ?? []).filter((d: any) => d.file === entry) };
  const d = diff(own(base), m[1] === "cr comment" ? down(own(have)) : own(have));
  return d && `not what the program gives without the ${m[1] === "bom" ? "byte-order mark" : m[1] === "cr" ? "lone \\r line ends" : "leading comment"}: ${d}`;
}
function diff(a: any, b: any, at = ""): string | null {
  if (a === b) return null;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== "object" || Array.isArray(a) !== Array.isArray(b))
    return `${at || "/"}: ref ${JSON.stringify(a)?.slice(0, 200)} ≠ crate ${JSON.stringify(b)?.slice(0, 200)}`;
  const keys = Array.isArray(a) ? [...Array(Math.max(a.length, b.length)).keys()] : [...new Set([...Object.keys(a), ...Object.keys(b)])];
  for (const k of keys) { const d = diff(a[k as any], b[k as any], `${at}/${k}`); if (d) return d; }
  return null;
}

// --text: every program again with characters of two, three and four bytes in it (a string's text, a comment, CRLF line
// ends), so that an offset counted in the wrong unit shows; and, when checking, broken in two places each — cut short, or
// such a character put between two tokens — where the two must refuse it with one message, on one line. The places are
// drawn from a fixed seed. A program is one that parses no more than the original did: what is compared is the two sides.
if (textMode) {
  let seed = 7; const pick = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n;
  const INS = ["é", "漢", "😀", "e\u0301", "\ufeff", "\u2028", "\u00a0", "\u0085", "é\n", "\"é", "`漢", "/*é", "//é\n", "<é", "\r\n", "\r", "//é\r"];
  const own = reqs.splice(0);
  for (const r of own) {
    const entry = r.files[r.entry]; if (entry === undefined) continue;
    const wide = (t: string) => t.replace(/(from\s*|import\s*|fetch\w*\(\s*)?"([^"\n\\]*)"/g, (m, kept, x) => kept ? m : `"é${x}漢😀"`).replace(/\/\/ /g, "// 😀é ");
    const files = (f: (t: string) => string) => ({ ...r.files, [r.entry]: f(entry) });
    reqs.push({ ...r, id: `${r.id} (wide)`, files: files(wide) }, { ...r, id: `${r.id} (crlf)`, files: files(t => wide(t).replace(/\n/g, "\r\n")) });
    // CP-8h: a leading byte-order mark, lone `\r` line ends, and a line comment ended by one; the first two must also give
    // what (wide) gives, on each side (sameAs, below)
    reqs.push({ ...r, id: `${r.id} (bom)`, files: files(t => "\ufeff" + wide(t)) }, { ...r, id: `${r.id} (cr)`, files: files(t => wide(t).replace(/\n/g, "\r")) });
    if (lowerMode || projectMode) continue;
    reqs.push({ ...r, id: `${r.id} (cr comment)`, files: files(t => ("// a comment\n" + wide(t)).replace(/\n/g, "\r")) });
    const chars = [...entry]; const cut = chars.slice(0, pick(chars.length + 1)).join("");
    const gaps = [0, entry.length]; for (let i = 1; i < entry.length; i++) if (!/^[\w$]{2}$/.test(entry.slice(i - 1, i + 1)) && (entry.slice(0, i) as any).isWellFormed()) gaps.push(i);
    const at = gaps[pick(gaps.length)], ins = INS[pick(INS.length)];
    reqs.push({ ...r, id: `${r.id} (cut ${cut.length})`, files: files(() => cut + ["é", "😀\n", "漢 ", "\"é"][pick(4)]) }, { ...r, id: `${r.id} (${JSON.stringify(ins)} at ${at})`, files: files(t => t.slice(0, at) + ins + t.slice(at)) });
  }
}
if (process.env.RX_BUILT !== "1") execFileSync("cargo", ["build", "--profile", process.env.RX_PROFILE ?? "release", "--quiet"], { cwd: join(root, "compiler"), stdio: "inherit" });
if (lowerMode) process.exit(await lower());
if (projectMode) process.exit(await project());
const out = rxc("conform", JSON.stringify(reqs));
const got = new Map((JSON.parse(out) as any[]).map(x => [x.id, x]));
let bad = 0;
for (const r of reqs) {
  const want = refOf(r); const { id: _, spans, ...have } = got.get(r.id) ?? {};
  const broken = textMode && / at \d+\)$/.test(r.id);   // (a line break put after a declaration's word: its span starts on the line before its name's)
  const d = diff(want, have) ?? (!broken && spans && Object.keys(spans).length ? `spans (CP-8): ${JSON.stringify(spans).slice(0, 400)}` : null) ?? sameAs(r.id, have, undefined, r.entry);
  if (d) { bad++; console.log(`FAIL ${r.id}\n  ${d}`); } else if (verbose) console.log(`ok   ${r.id}`);
}
console.log(`${reqs.length - bad}/${reqs.length} programs: the crate agrees with ref/ (AST, diagnostics, signatures, resolved model), and its spans hold (CP-8)`);
process.exit(bad ? 1 : 0);

/** --lower: ref/compile's modules against the crate's, through Solid's compiler for each target. */
async function lower(): Promise<number> {
  const { compileModules, CompileError } = await import("./compile/emit.ts");
  const { lowerViews, STRING_RENDERER } = await import("./compile/jsx.ts");
  const { parseSync, transformSync } = await import("rolldown/utils");
  const { parseStmts } = await import("./src/parse.ts");
  // (a comment is dropped where it stands, but one that says something to a bundler)
  const plain = (code: string) => parseSync("module.js", code, { lang: "js", sourceType: "module" }).comments.filter(c => !/^\s*[@#]__(PURE|NO_SIDE_EFFECTS)__\s*$/.test(c.value)).reverse().reduce((t, c) => t.slice(0, c.start) + (c.value.includes("\n") ? "\n" : " ") + t.slice(c.end), code);
  const norm = (code: string) => { const r = transformSync("module.js", plain(code), { lang: "js", sourceType: "module" }); return r.errors.length ? `oxc: ${r.errors[0].message}\n${code}` : r.code; };
  const out = rxc("lower", JSON.stringify(reqs.map(r => ({ ...r, renderer: STRING_RENDERER, maps: true, ...(devMode ? { dev: "" } : {}) }))));
  const got = new Map((JSON.parse(out) as any[]).map(x => [x.id, x]));
  let bad = 0, compiled = 0, modules = 0, mapped = 0;
  for (const r of reqs) {
    const have = got.get(r.id);
    let set: ReturnType<typeof loadModules> | undefined;
    let want: any;
    try {
      set = loadModules(r.entry, p => r.files[p], r.conformance);
      if (checkModules(set).diags.length) want = { refused: true };
      else {
        const extra = (r.extra ?? []).map(s => { try { return parseStmts(s); } catch { return []; } });
        let c; try { c = compileModules(set, { extraStmts: extra, ...(devMode ? { dev: "" } : {}) }); } catch (e) { if (!(e instanceof CompileError)) throw e; c = null; want = { compileError: (e as Error).message }; }
        if (c && process.env.LOWER_OUT_RAW) { const { appendFileSync } = await import("node:fs"); for (const [name, code] of c.files) appendFileSync(process.env.LOWER_OUT_RAW, JSON.stringify({ id: r.id, name, code }) + "\n"); }   // ref's own text, before Solid's compiler
        if (c) {
          const files: Record<string, Record<string, string>> = {};
          for (const [k, target] of [["universal", "universal"], ["dom", "dom"], ["ssr", "ssr"], ["spa", "spa"]] as const) {
            for (const [name, code] of lowerViews(c.files, target)) (files[name] ??= {})[k] = code;
          }
          want = { entry: c.entry, css: c.css, files };
        }
      }
    } catch (e) { want = { error: (e as Error).message }; }
    let d: string | null = null;
    if (want.files && have?.files) {
      compiled++;
      if (want.entry !== have.entry) d = `entry: ref ${want.entry} ≠ crate ${have.entry}`;
      else if (want.css !== have.css) d = `css: ref ${JSON.stringify(want.css).slice(0, 300)} ≠ crate ${JSON.stringify(have.css).slice(0, 300)}`;
      else for (const name of new Set([...Object.keys(want.files), ...Object.keys(have.files)])) {
        modules++;
        for (const k of ["universal", "dom", "ssr", "spa"]) {
          const a = want.files[name]?.[k], b = have.files[name]?.[k];
          if (typeof b !== "string") { d = `${name} ${k}: crate ${JSON.stringify(b)}`; break; }
          const [x, y] = [norm(a), norm(b)];
          if (process.env.LOWER_OUT) { const { appendFileSync } = await import("node:fs"); appendFileSync(process.env.LOWER_OUT, JSON.stringify({ id: r.id, name, k, code: y }) + "\n"); }   // every module as the crate printed it (normalized), to compare two trees
          if (x !== y && process.env.DUMP) { const { writeFileSync } = await import("node:fs"); writeFileSync(`${process.env.DUMP}/ref.${k}.js`, x); writeFileSync(`${process.env.DUMP}/crate.${k}.js`, y); }
          if (x !== y) { const xl = x.split("\n"), yl = y.split("\n"); const i = xl.findIndex((l, j) => l !== yl[j]); d = `${name} ${k} line ${i + 1}:\n    ref:   ${xl[i]}\n    crate: ${yl[i]}`; break; }
        }
        if (d) break;
      }
      if (!d) for (const name of Object.keys(have.files)) {
        const path = name === "main.mjs" ? set!.entry : set!.order[+name.slice(1, -4)];
        for (const k of ["universal", "dom", "ssr"]) { d = checkMap(have.files[name][k], have.maps?.[name]?.[k], set!.programs.get(path)!, r.files[path] ?? "", k); if (d) { d = `${name} ${k} map: ${d}`; break; } mapped++; }
        if (d) break;
      }
    } else d = diff(want, (({ id: _, ...x }) => x)(have ?? {}));
    if (!d) d = sameAs(r.id, have, x => x?.files ?? (({ id: _, ...y }) => y)(x ?? {}));
    if (d) { bad++; console.log(`FAIL ${r.id}\n  ${d}`); } else if (verbose) console.log(`ok   ${r.id}`);
  }
  console.log(`${reqs.length - bad}/${reqs.length} programs lowered alike (${compiled} compiled, ${modules} modules × universal, dom, ssr, spa; ${mapped} source maps onto .rx checked)`);
  return bad ? 1 : 0;
}

/** Base64 VLQ `mappings` → [generated line, generated column, source line] (0-based). */
function decodeMappings(mappings: string): [number, number, number][] {
  const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const out: [number, number, number][] = []; let srcLine = 0;
  mappings.split(";").forEach((line, gl) => {
    let gc = 0;
    for (const seg of line.split(",").filter(Boolean)) {
      const v: number[] = []; let shift = 0, n = 0;
      for (const ch of seg) { const d = B64.indexOf(ch); n += (d & 31) << shift; if (d & 32) shift += 5; else { v.push(n & 1 ? -(n >>> 1) : n >>> 1); n = 0; shift = 0; } }
      gc += v[0]; if (v.length >= 4) { srcLine += v[2]; out.push([gl, gc, srcLine]); }
    }
  });
  return out;
}
/** CP-1c: a module's source map onto its `.rx`. Every mapped line is the module's; each source or equation declared once
 *  is declared (`const v$x`, `const [v$x, w$x]`) at a position mapped to its line; on dom, every element's line is mapped. */
function checkMap(code: string, map: string | undefined, prog: any, text: string, target: string): string | null {
  if (!map) return "none";
  const m = JSON.parse(map); const nlines = text.split(/\r\n|\r|\n/).length;   // CP-8h: lines as a position counts them
  if (m.sourcesContent?.[0] !== text) return "sourcesContent is not the module's text";
  const toks = decodeMappings(m.mappings);
  const outside = toks.find(t => t[2] < 0 || t[2] >= nlines); if (outside) return `line ${outside[2] + 1} is past the module's ${nlines}`;
  const decls: { name: string; line: number }[] = []; const els = new Set<number>();
  const markup = (ms: any[]) => { for (const x of ms ?? []) { if (x.k === "el" && x.tag && x.line) els.add(x.line); for (const v of Object.values(x)) if (Array.isArray(v) && v.length && typeof v[0] === "object" && v[0]?.k) markup(v as any[]); if (Array.isArray(x.decls)) walk(x.decls); } };
  const walk = (ds: any[]) => { for (const x of ds) { if (x.k === "source" || x.k === "eq") decls.push(x); if (x.decls) walk(x.decls); if (x.view) markup(x.view); } };
  walk(prog.decls);
  const lines = code.split("\n"); let checked = 0;
  for (const dcl of decls) {
    if (decls.filter(x => x.name === dcl.name).length > 1) continue;
    const re = new RegExp(`(?:const|let|var)\\s+\\[?\\s*v\\$${dcl.name.replace(/\$/g, "\\$")}\\b`, "g");
    const hits = [...code.matchAll(re)]; if (hits.length !== 1) continue;
    const before = code.slice(0, hits[0].index!); const gl = before.split("\n").length - 1; const gc = gl ? before.length - before.lastIndexOf("\n") - 1 : before.length;
    const at = toks.filter(t => t[0] === gl && t[1] <= gc).pop();
    if (!at) return `${dcl.name} (line ${dcl.line}): no mapping at ${gl + 1}:${gc + 1} — ${lines[gl]?.trim().slice(0, 80)}`;
    if (at[2] + 1 !== dcl.line) return `${dcl.name} maps to line ${at[2] + 1}, declared on ${dcl.line} — ${lines[gl]?.trim().slice(0, 80)}`;
    checked++;
  }
  if (target === "dom") { const seen = new Set(toks.map(t => t[2] + 1)); const miss = [...els].find(l => !seen.has(l)); if (miss) return `element on line ${miss} is not mapped`; }
  return null;
}

/** --project: types/project.ts's projection against the crate's, and the crate's mappings onto the `.rx`. */
async function project(): Promise<number> {
  const { projectModules, PRELUDE } = await import("./types/project.ts");
  const { parseSync } = await import("rolldown/utils");
  // CP-5, CP-8c (2026-11-29): the crate prints a module's projection with a printer of its own (compiler/src/tsx.rs), so its
  // text is not types/project.ts's: what is held is that the two are one program — the syntax tree oxc's parser reads from
  // each, with positions, quoting, the parentheses a printer adds and JSX layout (white space with a line break) set aside,
  // and what the parser says of it — and that every mapping the crate makes holds (below). The other files it writes (a
  // `.d.rx`'s declaration, a signature's or a JS module's stub) are text, compared as text.
  const SKIP = new Set(["start", "end", "range", "loc", "raw"]);
  const strip = (x: any): any => Array.isArray(x)
    ? x.filter(n => !(n?.type === "EmptyStatement" || n?.type === "JSXText" && /^\s*$/.test(n.value) && n.value.includes("\n"))).map(strip)
    : x && typeof x === "object" ? Object.fromEntries(Object.entries(x).filter(([k]) => !SKIP.has(k)).map(([k, v]) => [k, strip(v)])) : x;
  const program = (path: string, code: string) => {
    if (!path.endsWith(".tsx")) return code;
    const r = parseSync("projection.tsx", code, { lang: "tsx", astType: "ts", preserveParens: false });
    return { program: strip(r.program), errors: r.errors.map((e: any) => e.message) };
  };
  // CP-8c: the printer records each range and each piece of helper text as it writes it (nothing in rxc reads the print
  // back); each must be a node oxc's parser reads in that text, or the parentheses the printer put around one. Offsets
  // are the crate's (UTF-8), the parser's UTF-16.
  const offNode = (f: any): string[] => {
    if (!f.path.endsWith(".tsx") || !(f.ranges.length + f.generated.length)) return [];
    const r = parseSync("projection.tsx", f.code, { lang: "tsx", astType: "ts", preserveParens: true });
    const nodes = new Set<string>();
    const walk = (x: any) => {
      if (Array.isArray(x)) { x.forEach(walk); return; }
      if (!x || typeof x !== "object") return;
      if (typeof x.start === "number" && typeof x.type === "string") nodes.add(`${x.start},${x.end}`);
      // (TS-ESTree's identifier holds its type annotation, `props: T`; oxc's own tree, the name alone)
      if (x.type === "Identifier" && x.typeAnnotation) nodes.add(`${x.start},${x.start + x.name.length}`);
      for (const [k, v] of Object.entries(x)) if (k !== "parent" && v && typeof v === "object") walk(v);
    };
    walk(r.program);
    const u16: number[] = [];
    let at = 0;
    for (const ch of f.code) { const n = Buffer.byteLength(ch); for (let i = 0; i < n; i++) u16.push(at); at += ch.length; }
    u16.push(at);
    const off = (g: number, l: number) => !nodes.has(`${u16[g]},${u16[g + l]}`);
    return [...f.ranges.filter(([g, l]: number[]) => off(g, l)).map(([g, l, s, n]: number[]) => `range ${JSON.stringify(f.code.slice(u16[g], u16[g + l]).slice(0, 40))} at ${g} (.rx ${s}+${n})`),
      ...f.generated.filter(([g, l]: number[]) => off(g, l)).map(([g, l]: number[]) => `generated ${JSON.stringify(f.code.slice(u16[g], u16[g + l]).slice(0, 40))} at ${g}`)];
  };
  const raw = rxc("project", JSON.stringify(reqs)), out = JSON.parse(raw);
  if (process.env.DUMP_PROJECT) writeFileSync(process.env.DUMP_PROJECT, raw);   // the crate's answer as it came, to compare two builds
  const got = new Map((out.programs as any[]).map(x => [x.id, x]));
  let bad = 0, n = 0, maps = 0, extents = 0, files = 0, names = 0, ambiguous = 0, own = 0;
  // CP-8: a mapping whose two sides are the same text may still be the wrong occurrence of a name; the crate checks each
  // against the syntax tree (project.rs, names_misplaced): the `.rx` text, a few bytes on each side, of each that is not
  const misplaced = (r: Req, f: any) => f.misplaced.slice(0, 3).map(([g, s, l]: number[]) => { const t = r.files[f.rx] ?? ""; return `${JSON.stringify(t.slice(Math.max(0, s - 12), s) + "⟦" + t.slice(s, s + l) + "⟧" + t.slice(s + l, s + l + 12))} at ${s} (projection ${g})`; }).join("; ") + (f.misplaced.length > 3 ? `; and ${f.misplaced.length - 3} more` : "");
  if (out.prelude !== PRELUDE) { bad++; console.log("FAIL prelude: compiler/src/prelude.ts is not types/project.ts's PRELUDE"); }
  for (const r of reqs) {
    const read = (p: string) => r.files[p];
    let set; try { set = loadModules(r.entry, read, r.conformance); } catch { continue; }
    if (checkModules(set).diags.length) continue;                     // the checker refused it: nothing is projected (types/run.ts)
    n++;
    const want = projectModules(set).map(p => ({ path: p.path, rx: p.rx, code: program(p.path, p.code) }));
    const have = got.get(r.id);
    const d = have?.files ? diff(want, have.files.map((f: any) => ({ path: f.path, rx: f.rx, code: program(f.path, f.code) })))
      ?? (have.files.some((f: any) => f.unverified) ? `mappings that do not hold: ${have.files.filter((f: any) => f.unverified).map((f: any) => `${f.path} ${f.unverified}`).join(", ")}` : null)
      ?? (have.files.map((f: any) => [f.path, offNode(f)]).filter(([, o]: any) => o.length).map(([p, o]: any) => `${p}: ${o.length} extents that are no node of the parse: ${o.slice(0, 3).join("; ")}`).join(", ") || null)
      ?? (have.files.some((f: any) => f.misplaced?.length) ? `names mapped to another occurrence than the syntax tree's: ${have.files.filter((f: any) => f.misplaced?.length).map((f: any) => `${f.path} ${f.misplaced.length}: ${misplaced(r, f)}`).join(", ")}` : null)
      : `crate: ${JSON.stringify(have).slice(0, 300)}`;
    const same = d ? null : sameAs(r.id, have.files, fs => fs.map((f: any) => ({ path: f.path, code: f.code, lines: f.lines })));
    if (same) { bad++; console.log(`FAIL ${r.id}\n  ${same}`); continue; }
    if (d) { bad++; console.log(`FAIL ${r.id}\n  ${d}`); continue; }
    for (const f of have.files) { files++; maps += f.mappings.length; extents += f.ranges.length + f.generated.length; names += f.names ?? 0; ambiguous += f.ambiguous ?? 0; own += f.own_ambiguous ?? 0; }
    if (verbose) console.log(`ok   ${r.id}`);
  }
  console.log(`${n - bad}/${n} accepted programs: the crate's projection is types/project.ts's program (${files} files, ${maps} mappings onto .rx, all holding; ${extents} ranges and helper extents, each a node of its parse; ${names} of them names found in a node's text, ${ambiguous} where the node holds the word more than once — ${own} of them in its own text — each mapped to an occurrence in its node's own text)`);
  return bad ? 1 : 0;
}
