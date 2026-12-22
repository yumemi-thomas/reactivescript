// A3 (audit 2026-12-12): the package builder removes what an earlier build wrote and this one does not, once this one
// has written everything, and nothing else. After an entry is removed, a module renamed or a JS helper dropped, an
// incremental build packs exactly the files, with exactly the contents, of a clean build, plus the unrelated files a
// person put under dist; a build that fails leaves dist as it was. Both builders: the Node-API one
// (compiler/build-lib.mjs) and `rxc build --lib`. Needs `npm run build` and `cargo build --release` in compiler/, and
// ref/node_modules (TypeScript, Solid).   node compiler/test/build-lib.mjs
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { spawnSync, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../..");
const ws = path.join(here, ".out/build-lib"); rmSync(ws, { recursive: true, force: true }); mkdirSync(ws, { recursive: true });
const rxc = path.join(repo, "compiler/target/release/rxc");
const row = name => ({ reactivescript: `./dist/${name}.d.rx`, types: `./dist/${name}.d.ts`, browser: `./dist/browser/${name}.js`, node: `./dist/server/${name}.js`, default: `./dist/browser/${name}.js` });
const manifest = names => JSON.stringify({ name: "kit", version: "1.0.0", type: "module", files: ["dist"], peerDependencies: { "@solidjs/web": "^2.0.0" }, exports: Object.fromEntries(names.map(n => [n === "index" ? "." : `./${n}`, row(n)])) });
const put = (dir, files) => { for (const [f, t] of Object.entries(files)) { const p = path.join(dir, f); if (t === null) rmSync(p, { force: true }); else { mkdirSync(path.dirname(p), { recursive: true }); writeFileSync(p, t); } } };
function pkg(name, files) {
  const dir = path.join(ws, name);
  mkdirSync(path.join(dir, "node_modules"), { recursive: true });
  for (const d of ["tsrs", "solid-js", "@solidjs"]) symlinkSync(path.join(repo, "ref/node_modules", d), path.join(dir, "node_modules", d), "dir");
  put(dir, files);
  return dir;
}
const build = (dir, cli) => cli
  ? spawnSync(rxc, ["build", "--lib", dir], { encoding: "utf8" })
  : spawnSync(process.execPath, [path.join(repo, "compiler/build-lib.mjs")], { cwd: dir, encoding: "utf8" });
const walk = dir => existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap(e => e.isDirectory() ? walk(path.join(dir, e.name)).map(f => e.name + "/" + f) : [e.name]).sort() : [];
const tree = dir => Object.fromEntries(walk(path.join(dir, "dist")).map(f => [f, readFileSync(path.join(dir, "dist", f), "utf8")]));
const packed = dir => JSON.parse(execFileSync("npm", ["pack", "--dry-run", "--ignore-scripts", "--offline", "--json"], { cwd: dir, encoding: "utf8" }))[0].files.map(f => f.path).sort();

let pass = 0, fail = 0;
const check = (name, ok, detail) => { if (ok) pass++; else fail++; console.log(`${ok ? "✓" : "✗"} ${name}${ok ? "" : `\n  ${String(detail).slice(0, 2000)}`}`); };
const sameTree = (a, b, extra = []) => {
  const ta = tree(a), tb = tree(b);
  for (const f of extra) delete ta[f];
  const keys = [...new Set([...Object.keys(ta), ...Object.keys(tb)])].sort();
  // a source map names its source by a relative path, the same in both packages
  const diff = keys.filter(k => ta[k] !== tb[k]);
  return diff.length ? diff.join(", ") : null;
};

const v1 = {
  "src/index.rx": 'import { shout } from "./util.js"\nimport { helper } from "./part.rx"\nexport fn greet(s: string) => shout(s) + helper\n',
  "src/part.rx": 'export helper = "!"\n',
  "src/util.js": "export const shout = s => s.toUpperCase();\n",
  "src/util.d.rx": "export pure fn shout(s: string): string\n",
  "src/util.d.ts": "export declare const shout: (s: string) => string;\n",
  "src/extra.rx": 'export component Extra() {\n  <style>.extra { color: red }</style>\n  <p class="extra">secret extra source</p>\n}\n',
};
// v2: the `./extra` entry and its source removed, part.rx renamed piece.rx, the JS helper no longer used
const v2 = {
  "src/index.rx": 'import { helper } from "./piece.rx"\nexport fn greet(s: string) => s + helper\n',
  "src/part.rx": null, "src/piece.rx": 'export helper = "!"\n',
  "src/util.js": null, "src/util.d.rx": null, "src/util.d.ts": null, "src/extra.rx": null,
};
for (const cli of [false, true]) {
  const how = cli ? "rxc build --lib" : "build-lib.mjs";
  const types = pkg(`hoisted-${cli}`, {
    ...v1, "package.json": manifest(["index"]),
    "src/util.d.ts": v1["src/util.d.ts"] + 'export type Hidden = import("visible-only-here").Item;\n',
    "node_modules/visible-only-here/index.d.ts": "export type Item = string;",
  });
  const missing = build(types, cli);
  check(how + " refuses a hoisted type dependency before publishing files", missing.status !== 0 &&
    /util.d.ts imports visible-only-here outside the declared package dependencies/.test(missing.stderr) &&
    !existsSync(path.join(types, "dist/index.d.ts")), missing.stderr);
  put(types, { "package.json": JSON.stringify({ ...JSON.parse(manifest(["index"])), dependencies: { "visible-only-here": "1.0.0" } }) });
  const declared = build(types, cli);
  check(how + " accepts the same declaration with a direct dependency", declared.status === 0, declared.stderr);
  const inc = pkg(`inc-${cli}`, { "package.json": manifest(["index", "extra"]), ...v1 });
  let r = build(inc, cli);
  check(`${how}: the first build`, r.status === 0, r.stderr + r.stdout);
  const first = tree(inc);
  check(`${how}: ...and lists what it wrote, a copied declaration among them`, JSON.parse(first[".rx-build.json"] ?? "{}").files?.includes("util.d.ts"), first[".rx-build.json"]);
  check(`${how}: ...writes the extra entry, its map and stylesheet, the renamed module and the helper`, ["browser/extra.js", "browser/extra.js.map", "browser/extra.js.css", "server/extra.js", "extra.d.rx", "extra.d.ts", "browser/part.js", "browser/util.js", "server/util.js"].every(f => f in first), Object.keys(first).join(", "));
  // unrelated files under dist: a person's notes, a browser-only script with no map, a declaration of their own
  const manual = {
    "NOTES.txt": "mine\n", "browser/manual.js": "export const manual = 1;\n", "types.d.ts": "export type Mine = 1;\n",
    "browser/shared.js": "export const shared = true;", "server/shared.js": "export const shared = true;",
    "browser/notes.js.map": '{"sources":["manual.rx"]}',
  };
  const unrelated = Object.keys(manual);
  put(inc, Object.fromEntries(unrelated.map(name => ["dist/" + name, manual[name]])));

  // a failing build writes and removes nothing
  put(inc, { "package.json": manifest(["index"]), ...v2, "src/index.rx": "export fn greet(s: string) => s + missing\n" });
  r = build(inc, cli);
  const kept = tree(inc);
  check(`${how}: a failing build fails`, r.status !== 0, r.stdout);
  const sorted = o => JSON.stringify(Object.entries(o).sort(([a], [b]) => a < b ? -1 : 1));
  check(`${how}: ...and leaves dist exactly as it was`, sorted(kept) === sorted({ ...first, ...manual }), walk(path.join(inc, "dist")).join(", "));

  // Declarations are emitted from generated TSX. The author only has the
  // RX sources, including import aliases, astral characters and CRLF.
  const expr = '  .map(n => "🏷" + n).toSorted()';
  put(inc, {
    "src/index.rx": 'export { rank as show } from "./sorted.rx"\n',
    "src/sorted.rx": [
      '// the list', '', 'export fn rank(xs: number[]) => xs', expr,
      'type Row = { n: number }', 'export fn start(): Row {', '  n = "wrong"', '  { n }', '}', '',
    ].join("\r\n"),
  });
  r = build(inc, cli);
  check(how + " reports the source module and UTF-16 column in a multiline expression",
    r.status !== 0 && r.stderr.includes("src/sorted.rx(4," + (expr.indexOf("toSorted") + 1) + "): error TS2550")
    && !r.stderr.includes(".rx.tsx"), r.stderr);
  check(how + " points a wrong result at the returned record",
    r.stderr.includes("src/sorted.rx(8,3): error TS2322"), r.stderr);
  check(how + " preserves the previous package on a type error", sorted(tree(inc)) === sorted(kept));
  put(inc, { "src/sorted.rx": null });

  put(inc, { "src/index.rx": v2["src/index.rx"] });
  put(inc, { "dist/browser/extra.js": "edited by hand" });
  r = build(inc, cli);
  check(how + " preserves a modified obsolete file and fails before writing", r.status !== 0 &&
    /modified library output/.test(r.stderr) && sorted(tree(inc)) === sorted({ ...kept, "browser/extra.js": "edited by hand" }), r.stderr);
  const obsolete = path.join(inc, "dist/browser/extra.js");
  const external = path.join(inc, "outside.js");
  writeFileSync(external, first["browser/extra.js"]);
  rmSync(obsolete);
  symlinkSync(external, obsolete);
  r = build(inc, cli);
  check(how + " refuses a symlink even if its contents match", r.status !== 0 &&
    /symlink in library output/.test(r.stderr) && existsSync(obsolete) &&
    readFileSync(external, "utf8") === first["browser/extra.js"], r.stderr);
  rmSync(obsolete);
  put(inc, { "dist/browser/extra.js": first["browser/extra.js"] });
  r = build(inc, cli);
  check(`${how}: the build after the entry's removal, a rename and a dropped helper`, r.status === 0, r.stderr + r.stdout);
  const left = walk(path.join(inc, "dist")).filter(f => /extra|part|util/.test(f));
  check(`${how}: ...leaves nothing of the removed entry, the old module or the helper`, left.length === 0, left.join(", "));
  check(`${how}: ...keeps the unrelated files`, unrelated.every(f => existsSync(path.join(inc, "dist", f))), walk(path.join(inc, "dist")).join(", "));
  const secret = Object.entries(tree(inc)).filter(([, t]) => t.includes("secret extra source")).map(([f]) => f);
  check(`${how}: ...and no file carries the removed source`, secret.length === 0, secret.join(", "));

  const clean = pkg(`clean-${cli}`, { "package.json": manifest(["index"]), ...Object.fromEntries(Object.entries({ ...v1, ...v2 }).filter(([, t]) => t !== null)) });
  r = build(clean, cli);
  check(`${how}: a clean build of the same sources`, r.status === 0, r.stderr + r.stdout);
  const differ = sameTree(inc, clean, unrelated);
  check(`${how}: the incremental dist equals the clean one, file for file and byte for byte (unrelated files aside)`, differ === null, differ);
  const pi = packed(inc).filter(f => !unrelated.some(u => f === "dist/" + u)), pc = packed(clean);
  check(`${how}: ...and so do their pack lists`, JSON.stringify(pi) === JSON.stringify(pc), `incremental ${pi.join(", ")}\n  clean ${pc.join(", ")}`);
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
