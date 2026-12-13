// Spike: rx-tsc (tsrs, in-process overlay) against native TypeScript 7.1 with a content mapper, on bench units.
//   node run.mjs <out dir> <task id>... [--reps n] [--mapper node|rust] [--mode split|drop]
// A unit is a task's program, or one of its variants rx-tsc is asked about by the benchmark: each `types` probe and each
// `bad` entry refused by TypeScript (`ts`). Each unit is a copy under <out>/<task>/<k>, whose node_modules resolve to the
// bench workspace's. Every result is written to a file; nothing is read through a pipe.
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync, readdirSync, lstatSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const rs = path.join(root, "rs");
const ws = path.join(rs, "bench/.out/ws");
const RXC = path.join(rs, "compiler/target/release/rxc");
const TSGO = path.join(root, "ts7/node_modules/@typescript/typescript-darwin-arm64/lib/tsc");
const TSRS = path.join(rs, "tooling/rx-language-server/node_modules/@tsrs/darwin-arm64/tsrs");
const MAPPER = { rust: [path.join(root, "rsvelte/target/release/rsvelte-typescript-content-mapper")], node: [process.execPath, "--max-old-space-size=512", path.join(here, "mapper.mjs")] };
const args = process.argv.slice(2);
const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const reps = Number(opt("--reps", "3")), mapper = opt("--mapper", "rust"), mode = opt("--mode", "split");
const positional = args.filter((a, i) => !a.startsWith("--") && !(i > 0 && args[i - 1].startsWith("--")));
const [outArg, ...ids] = positional; const out = path.resolve(outArg);
mkdirSync(out, { recursive: true });
const nm = path.join(out, "node_modules");
if (!existsSync(nm)) symlinkSync(path.join(ws, "node_modules"), nm, "dir");

/** /usr/bin/time -l around a command: wall, user+sys of the process and its children, peak RSS. */
function timed(cmd, argv, cwd, env, file, timeout = 180000) {
  const r = spawnSync("/usr/bin/time", ["-l", cmd, ...argv], { cwd, env: { ...process.env, ...env }, encoding: "utf8", timeout, maxBuffer: 1 << 26 });
  writeFileSync(file, r.stdout ?? "");
  writeFileSync(file + ".err", r.stderr ?? "");
  const e = r.stderr ?? "";
  const m = /([\d.]+) real\s+([\d.]+) user\s+([\d.]+) sys/.exec(e), rss = /(\d+)\s+maximum resident set size/.exec(e);
  return { status: r.status, signal: r.signal, wall: m ? +m[1] : NaN, cpu: m ? +m[2] + +m[3] : NaN, rssMB: rss ? Math.round(+rss[1] / 1048576) : NaN, stdout: r.stdout ?? "" };
}

/** `file(line,col): error TSnnnn: message` rows (the first line of each message), the crate's rows left out. */
function diags(text, dir) {
  const rows = [];
  for (const l of text.split("\n")) {
    const m = /^(.+?)\((\d+),(\d+)\): (error|warning) TS(\d+): (.*)$/.exec(l);
    if (m) rows.push({ file: path.relative(dir, path.resolve(dir, m[1])), line: +m[2], col: +m[3], code: +m[5], msg: m[6].trim() });
    else { const g = /^(error|warning) TS(\d+): (.*)$/.exec(l); if (g) rows.push({ file: "", line: 0, col: 0, code: +g[2], msg: g[3].trim() }); }
  }
  return rows;
}

function variants(task) {
  const vs = [{ k: "good", edits: [] }];
  (task.types ?? []).forEach((p, i) => vs.push({ k: `types${i}`, name: p.name, edits: [[p.file ?? "main.rx", p.edit]] }));
  (task.bad ?? []).forEach((b, i) => { if (b.ts && b.edit) vs.push({ k: `badts${i}`, name: b.name, edits: [[b.file ?? "main.rx", b.edit], ...(b.edit2 ? [[b.file2 ?? b.file ?? "main.rx", b.edit2]] : [])] }); });
  return vs;
}

const median = xs => { const s = [...xs].filter(Number.isFinite).sort((a, b) => a - b); return s.length ? s[(s.length - 1) >> 1] : NaN; };
const results = [];
const DEFAULT_TSCONFIG = { compilerOptions: { jsx: "preserve", jsxImportSource: "@solidjs/web", strict: true, noImplicitAny: true, target: "ES2022", module: "ESNext", moduleResolution: "Bundler", allowImportingTsExtensions: true, noEmit: true, skipLibCheck: true, lib: ["ES2023", "DOM", "DOM.Iterable"], types: [] }, include: ["**/*.rx", "**/*.d.ts"], exclude: ["node_modules", "dist", ".build"] };
for (const spec of ids) {
  const isDir = spec.startsWith("dir:"), id = isDir ? path.basename(spec.slice(4)) : spec, from = isDir ? path.resolve(spec.slice(4)) : path.join(ws, "tasks", id);
  const task = isDir ? {} : (await import(pathToFileURL(path.join(rs, "bench/tasks", id, "task.mjs")))).default;
  for (const v of variants(task)) {
    const dir = path.join(out, id, v.k);
    rmSync(dir, { recursive: true, force: true });
    cpSync(from, dir, { recursive: true, verbatimSymlinks: true });
    if (!existsSync(path.join(dir, "tsconfig.json"))) writeFileSync(path.join(dir, "tsconfig.json"), JSON.stringify(DEFAULT_TSCONFIG));
    let ok = true;
    for (const [f, [from, to]] of v.edits) {
      const p = path.join(dir, f), t = readFileSync(p, "utf8");
      if (t.split(from).length !== 2) { ok = false; break; }
      writeFileSync(p, t.replace(from, to));
    }
    const res = { id, k: v.k, name: v.name ?? "the program", runs: { base: [], ts7: [] } };
    results.push(res);
    if (!ok) { res.error = "edit does not apply once"; continue; }
    mkdirSync(path.join(dir, ".spike"), { recursive: true });
    const S = f => path.join(dir, ".spike", f);
    // rx-tsc as the benchmark runs it (RXC: the release rxc)
    for (let r = 0; r <= reps; r++) res.runs.base.push(timed(process.execPath, ["--max-old-space-size=4096", path.join(rs, "tooling/rx-language-server/bin/tsc.js"), "--noEmit", "-p", "tsconfig.json", "--pretty", "false"], dir, { RXC }, S(`base${r}.txt`)));
    // the store, from the same analysis
    const store = S("store.json");
    res.storeOnly = timed(process.execPath, ["--max-old-space-size=4096", path.join(here, "build.cjs"), dir, store, "--mode", mode, "--no-materialize"], dir, { RXC }, S("store-only.txt"));
    res.build = timed(process.execPath, ["--max-old-space-size=4096", path.join(here, "build.cjs"), dir, store, "--mode", mode], dir, { RXC }, S("build.txt"));
    try { res.stats = JSON.parse(res.build.stdout.trim().split("\n").pop()); } catch { res.stats = { error: res.build.stdout.slice(0, 400) }; }
    const own = JSON.parse(readFileSync(path.join(dir, "tsconfig.json"), "utf8"));
    mkdirSync(path.join(dir, "node_modules/rx-mapper"), { recursive: true });
    writeFileSync(path.join(dir, "node_modules/rx-mapper/package.json"), JSON.stringify({ name: "rx-mapper", version: "0.0.0", typescript: { contentMapper: { exec: MAPPER[mapper] } } }));
    writeFileSync(path.join(dir, "tsconfig.ts7.json"), JSON.stringify({
      compilerOptions: { ...own.compilerOptions, allowArbitraryExtensions: true },
      include: own.include, exclude: [...(own.exclude ?? []), "**/*.d.rx"], ...(own.files ? { files: own.files } : {}),
      contentMappers: [{ package: "rx-mapper", extensions: [".rx"], options: { projections: store } }],
    }, null, 1));
    res.runs.tsrs = [];
    for (let r = 0; r <= reps; r++) res.runs.ts7.push(timed(TSGO, ["-p", "tsconfig.ts7.json", "--runExternalCode", "--pretty", "false", "--noEmit"], dir, {}, S(`ts7${r}.txt`)));
    for (let r = 0; r <= reps; r++) res.runs.tsrs.push(timed(TSRS, ["-p", "tsconfig.ts7.json", "--runExternalCode", "--pretty", "false", "--noEmit"], dir, {}, S(`tsrs${r}.txt`)));
    const b = diags(res.runs.base[0].stdout, dir);
    res.base = b;
    const key = d => `${d.file}|${d.line}|${d.col}|TS${d.code}|${d.msg}`, codeKey = d => `${d.file}|TS${d.code}|${d.msg}`;
    const compare = t => ({
      n: t.length, rows: t,
      same: b.filter(d => t.some(x => key(x) === key(d))).length,
      moved: b.filter(d => !t.some(x => key(x) === key(d)) && t.some(x => codeKey(x) === codeKey(d))).map(d => `${key(d)} -> ${t.filter(x => codeKey(x) === codeKey(d)).map(key).join(" / ")}`),
      onlyBase: b.filter(d => !t.some(x => codeKey(x) === codeKey(d))).map(key),
      onlyOther: t.filter(d => !b.some(x => codeKey(x) === codeKey(d))).map(key),
    });
    res.ts7 = compare(diags(res.runs.ts7[0].stdout, dir));
    res.tsrs = compare(diags(res.runs.tsrs[0].stdout, dir));
    // the same answer on every run of an arm
    res.varies = ["base", "ts7", "tsrs"].filter(k => new Set(res.runs[k].map(x => x.stdout)).size > 1);
    const s = rs => ({ coldWall: rs[0].wall, coldCpu: rs[0].cpu, warmWall: median(rs.slice(1).map(x => x.wall)), warmCpu: median(rs.slice(1).map(x => x.cpu)), rssMB: median(rs.map(x => x.rssMB)), status: rs.map(x => x.status).join(",") });
    res.time = { base: s(res.runs.base), ts7: s(res.runs.ts7), tsrs: s(res.runs.tsrs), build: { wall: res.build.wall, cpu: res.build.cpu }, storeOnly: { wall: res.storeOnly.wall, cpu: res.storeOnly.cpu } };
    delete res.storeOnly.stdout;
    for (const k of ["base", "ts7", "tsrs"]) res.runs[k] = res.runs[k].map(({ stdout, ...x }) => x);
    delete res.build.stdout;
    writeFileSync(path.join(out, "results.json"), JSON.stringify(results, null, 1));
    const line = (k, c) => `${k} ${c.n} same ${c.same} moved ${c.moved.length} onlyBase ${c.onlyBase.length} only${k} ${c.onlyOther.length}`;
    console.log(`${id}/${v.k}: base ${b.length} | ${line("ts7", res.ts7)} | ${line("tsrs", res.tsrs)} | warm wall base ${res.time.base.warmWall} ts7 ${res.time.ts7.warmWall} tsrs ${res.time.tsrs.warmWall} build ${res.build.wall}${res.varies.length ? " VARIES " + res.varies : ""}`);
  }
}
writeFileSync(path.join(out, "results.json"), JSON.stringify(results, null, 1));
