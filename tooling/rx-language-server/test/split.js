// G9 split, rx-tsc's JavaScript view of host files (src/split.js): a JS/TS host file beside the .rx modules runs against
// a split package's JavaScript (the factory only), though the program reads its named projection. A hand-written split
// package in the shape the builder writes (`rx-projection` the projection; `types` the factory, every other name
// `export type { … }`) and host files that read its values directly, through barrels (`export *`, `export * as ns`),
// through a host file the tsconfig does not name (imported from an .rx module), and the valid forms. The program's own
// options decide: `--verbatimModuleSyntax` on the command line, a `.js` file TypeScript does not check (`checkJs: false`,
// `// @ts-nocheck`), a checked `.js` file's unused named import (JavaScript keeps it). `--watch` checks each rebuild.
// Same prerequisites as test/tsc.js.
//   node test/split.js            VERBOSE=1 prints each run's output
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const repo = path.resolve(__dirname, "../../..");
const ws = path.join(__dirname, "../.test/split");
fs.rmSync(ws, { recursive: true, force: true });
const put = (dir, files) => { for (const [f, t] of Object.entries(files)) { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t); } };
const nm = path.join(ws, "node_modules");
fs.mkdirSync(path.join(nm, "@reactivescript"), { recursive: true });
for (const f of fs.readdirSync(path.join(repo, "ref/node_modules")).filter(f => !f.startsWith("."))) fs.symlinkSync(path.join(repo, "ref/node_modules", f), path.join(nm, f), "dir");
fs.symlinkSync(path.join(repo, "runtime"), path.join(nm, "@reactivescript/runtime"), "dir");
put(nm, {
  "split/package.json": JSON.stringify({ name: "split", version: "1.0.0", type: "module", exports: { ".": { "rx-projection": "./dist/index.d.ts", types: "./dist/index.abi.d.ts", default: "./dist/index.js" } } }),
  "split/dist/index.d.ts": [
    "export interface Item { id: number; name: string }",
    "export declare function area(a: number, b: number): number;",
    "export declare const count: () => number;",
    "declare const make: (app: unknown) => { area: typeof area; count: typeof count };",
    "export default make;",
    "",
  ].join("\n"),
  "split/dist/index.abi.d.ts": `export type { Item, area, count } from "./index.js";\nexport { default } from "./index.js";\n`,
  "split/dist/index.js": "export default app => ({ area: (a, b) => a * b, count: () => 1 });\n",
  // the same split with the ABI's names declared in place and exported by an explicit `export type { … }` list
  "split2/package.json": JSON.stringify({ name: "split2", version: "1.0.0", type: "module", exports: { ".": { "rx-projection": "./dist/index.d.ts", types: "./dist/index.abi.d.ts", default: "./dist/index.js" } } }),
  "split2/dist/index.d.ts": "export declare function area(a: number, b: number): number;\ndeclare const make: (app: unknown) => { area: typeof area };\nexport default make;\n",
  "split2/dist/index.abi.d.ts": "declare function area(a: number, b: number): number;\nexport type { area };\ndeclare const make: (app: unknown) => { area: typeof area };\nexport default make;\n",
  "split2/dist/index.js": "export default app => ({ area: (a, b) => a * b });\n",
  // an unsplit package: its named exports are values for everyone
  "kit/package.json": JSON.stringify({ name: "kit", version: "1.0.0", type: "module", types: "./index.d.ts", exports: { ".": { types: "./index.d.ts", default: "./index.js" } } }),
  "kit/index.d.ts": "export declare function area(a: number, b: number): number;\n",
  "kit/index.js": "export const area = (a, b) => a * b;\n",
});

const hosts = {
  "host.ts": `import { area } from "split";\nexport const n = area(1, 2);\n`,
  "barrel.ts": `export * from "split";\n`,
  "viaBarrel.ts": `import { area } from "./barrel.js";\nconsole.log(area);\n`,
  "barrelNs.ts": `export * as ns from "split";\n`,
  "viaBarrelNs.ts": `import { ns } from "./barrelNs.js";\nconsole.log(ns.area);\n`,
  "deep.ts": `import { area } from "./viaRelay.js";\nexport const d = area;\n`,
  "viaRelay.ts": `export * from "./barrel.js";\n`,
  "ns.ts": `import * as s from "split";\nexport const a = s.area;\nexport const { count } = s;\nexport const e = s["count"];\nconst alias = s;\nexport const c = alias.count;\nconst m = await import("split");\nexport const ma = m.area;\nimport x = s.area;\nexport const y = x;\n`,
  // an aliased value re-export, used (TypeScript 6.0.3 threw here under `export type *`)
  "relay2.ts": `export { area as aliased } from "split";\n`,
  "chain.ts": `import make from "split";\nimport { aliased } from "./relay2.js";\nexport const k = aliased(1, 2), f = make;\n`,
  // the forms that run: the factory, types, typeof, an unsplit package's names, a type through a barrel
  "fine.ts": [
    `import make, { type Item, area as A } from "split";`,
    `import { area as kitArea } from "kit";`,
    `import * as kitNs from "kit";`,
    `import * as ns from "split";`,
    `import type { Item as I3 } from "./barrel.js";`,
    `import { ns as N } from "./barrelNs.js";`,
    `export type T = Item | typeof A | I3 | typeof N.area | ns.Item;`,
    `export const f = make, k: number = kitArea(1, 2), kn: number = kitNs.area(1, 2), d = ns.default, f2 = N.default;`,
    `export const lazy = (await import("split")).default;`,
    `export type { Item as I2 } from "split";`,
    `export { default as factory } from "split";`,
    `export class C implements ns.Item { id = 1; name = "" }`,
    "",
  ].join("\n"),
  // a host file the tsconfig does not name: only main.rx imports it
  "lib/side.ts": `import { count } from "../barrel.js";\nexport const k: number = count();\n`,
  // TypeScript does not check it (checkJs: false): left as TypeScript leaves it
  "skip.js": `import * as s from "split";\nconsole.log(s.area);\n`,
  "main.rx": `import { k } from "./lib/side.ts"\nexport n = k + 1\n`,
};
const tsconfig = (extra, include) => JSON.stringify({ compilerOptions: { strict: true, noImplicitAny: false, target: "ES2022", module: "ESNext", moduleResolution: "Bundler", allowImportingTsExtensions: true, noEmit: true, skipLibCheck: true, lib: ["ES2022", "DOM"], types: [], allowJs: true, checkJs: false, ...extra }, include });
const run = ({ extra = {}, include = ["*.rx", "*.ts", "*.js"], files = hosts, args = [] } = {}) => {
  for (const f of fs.readdirSync(ws)) if (f !== "node_modules") fs.rmSync(path.join(ws, f), { recursive: true, force: true });
  put(ws, { ...files, "package.json": JSON.stringify({ name: "app", private: true, type: "module" }), "tsconfig.json": tsconfig(extra, include) });
  const r = spawnSync(process.execPath, [path.join(__dirname, "../bin/tsc.js"), ...args], { cwd: ws, encoding: "utf8" });
  const out = r.stdout + r.stderr;
  const at = new Map();   // "file:line" → codes reported there with the G9 explanation
  for (const l of out.split("\n")) {
    const m = /^(.+?):(\d+):\d+ - error (TS\d+|rx-tsc): .*split package/.exec(l); if (!m) continue;
    const k = `${m[1]}:${m[2]}`; at.set(k, [...(at.get(k) ?? []), m[3]]);
  }
  return { status: r.status, out, at };
};

let pass = 0, fail = 0;
function check(name, ok, got) {
  if (ok) pass++; else fail++;
  console.log(`${ok ? "  ✓" : "  ✗"} ${name}${!ok || process.env.VERBOSE ? `\n      ${JSON.stringify(got).slice(0, 3000)}` : ""}`);
}
const sameAs = (at, want) => {
  const got = Object.fromEntries([...at].map(([k, v]) => [k, v.sort().join(",")]));
  return JSON.stringify(Object.keys(got).sort().map(k => [k, got[k]])) === JSON.stringify(Object.keys(want).sort().map(k => [k, want[k]]));
};

const all = run();
const want = {
  "host.ts:2": "TS1362",
  "viaBarrel.ts:2": "TS1362",
  "viaBarrelNs.ts:2": "TS2339",
  "deep.ts:2": "TS1362",
  "ns.ts:2": "TS2339", "ns.ts:3": "TS2339", "ns.ts:4": "TS7053", "ns.ts:6": "TS2339", "ns.ts:8": "TS2339", "ns.ts:9": "TS1379", "ns.ts:10": "TS1362",
  "relay2.ts:1": "TS1448", "chain.ts:3": "TS1362",
  [path.join("lib", "side.ts") + ":2"]: "TS1362",
};
check("each value read without a run-time binding is reported (direct, through `export *` and `export * as ns` barrels, two barrels deep, namespace members, await import() and import =, an aliased re-export and its use), and nothing else",
  all.status !== 0 && sameAs(all.at, want), { at: Object.fromEntries(all.at), out: all.out });
check("a transitive report names the file it reaches the split package through",
  /viaBarrel\.ts:2:\d+ - error TS1362: .*"split" is a split package \(reached through "\.\/barrel\.ts"\)/.test(all.out), all.out);
check("the host file the tsconfig does not name, imported from an .rx module, is checked", all.at.has(path.join("lib", "side.ts") + ":2"), all.out);
check("a .js file TypeScript does not check (checkJs: false) and the valid forms are not reported", !/skip\.js|fine\.ts|barrel\.ts:|barrelNs\.ts:|main\.rx/.test(all.out), all.out);

const checked = run({ extra: { checkJs: true } });
check("...the same .js file under checkJs is (TS2339)", (checked.at.get("skip.js:2") ?? []).join() === "TS2339", checked.out);

const verbatim = run({ args: ["--verbatimModuleSyntax"] });
check("--verbatimModuleSyntax on the command line is the program's: the named value imports themselves (TS1485), an alias used only as a type included (verbatim keeps the import)",
  ["host.ts:1", "viaBarrel.ts:1", "fine.ts:1"].every(k => (verbatim.at.get(k) ?? []).includes("TS1485")) && ![...verbatim.at.keys()].some(k => k.startsWith("fine.ts:") && k !== "fine.ts:1") && !/kitArea|fine\.ts:[2-9]/.test(verbatim.out), verbatim.out);
const plainVerbatim = run();
check("...and without the flag, none of them", !["host.ts:1", "viaBarrel.ts:1", "fine.ts:1"].some(k => plainVerbatim.at.has(k)), plainVerbatim.out);
const isolated = run({ args: ["--isolatedModules"], files: { ...hosts, "relay.ts": `export { area } from "split";\n` } });
check("a value re-export of a split name is reported (TS1448), with no isolatedModules note when the command line sets it",
  (isolated.at.get("relay.ts:1") ?? []).join() === "TS1448" && !/only under isolatedModules/.test(isolated.out), isolated.out);
const relay = run({ files: { ...hosts, "relay.ts": `export { area } from "split";\n` } });
check("...and without it, said so", (relay.at.get("relay.ts:1") ?? []).join() === "TS1448" && /relay\.ts:1:\d+ - error TS1448: .*only under isolatedModules/.test(relay.out), relay.out);

const { "fine.ts": fine, "barrel.ts": barrel, "barrelNs.ts": barrelNs, "skip.js": skip } = hosts;
const valid = run({ files: { "fine.ts": fine, "barrel.ts": barrel, "barrelNs.ts": barrelNs, "skip.js": skip, "main.rx": "export n = 1\n" } });
check("a program of valid consumers passes", valid.status === 0 && valid.out.trim() === "", valid.out);
const typeError = run({ files: { "fine.ts": fine, "barrel.ts": barrel, "barrelNs.ts": barrelNs, "main.rx": "export n = 1\n", "typed.ts": `import { area } from "./barrel.js";\nexport type A = ReturnType<typeof area>;\nexport const s: string = 1;\n` } });
check("an ordinary type error in a host file that reaches a split package is tsc's alone (not repeated as G9)", typeError.status !== 0 && typeError.at.size === 0 && /typed\.ts\(3,14\): error TS2322|typed\.ts:3:14 - error TS2322/.test(typeError.out), typeError.out);

// a checked .js file keeps an unused named import (only TypeScript erases one, and only from TypeScript): Node fails to
// link it ("does not provide an export named"), so it is reported without verbatimModuleSyntax too
const unusedJs = {
  "unused.js": `import { area } from "split2";\nimport make from "split2";\nexport const f = make;\n`,
  "nocheck.js": `// @ts-nocheck\nimport { area } from "split2";\n`,
  "erased.ts": `import { area } from "split2";\nimport { count } from "split";\nimport make from "split2";\nexport const g = make;\n`,
  "main.rx": "export n = 1\n",
};
const unusedChecked = run({ extra: { checkJs: true }, files: unusedJs });
check("an unused named import of a split name in a checked .js file is reported (the ABI's explicit `export type { area }`), not in // @ts-nocheck JS, not in TypeScript (erased)",
  unusedChecked.status !== 0 && sameAs(unusedChecked.at, { "unused.js:1": "TS1485" }) && /unused\.js:1:10 - error TS1485: .*does not provide an export named 'area'/.test(unusedChecked.out), unusedChecked.out);
{ const linked = spawnSync(process.execPath, [path.join(ws, "unused.js")], { cwd: ws, encoding: "utf8" });
  check("...which Node indeed fails to link", linked.status !== 0 && /does not provide an export named 'area'/.test(linked.stderr), linked.stderr); }
const unusedUnchecked = run({ files: unusedJs });
check("...and not when TypeScript does not check the file (checkJs: false)", unusedUnchecked.status === 0 && unusedUnchecked.at.size === 0, unusedUnchecked.out);
const unusedVerbatim = run({ extra: { checkJs: true }, files: unusedJs, args: ["--verbatimModuleSyntax"] });
check("...under --verbatimModuleSyntax once (TypeScript's own TS1485), with the TypeScript file's imports now its too",
  sameAs(unusedVerbatim.at, { "unused.js:1": "TS1485", "erased.ts:1": "TS1485", "erased.ts:2": "TS1485" }) && /unused\.js:1:10 - error TS1485: .*verbatimModuleSyntax/.test(unusedVerbatim.out), unusedVerbatim.out);
const reexportVerbatim = run({ files: { ...hosts, "relay.ts": `export { area } from "split";\n` }, args: ["--verbatimModuleSyntax"] });
check("a re-export under --verbatimModuleSyntax carries no isolatedModules note", (reexportVerbatim.at.get("relay.ts:1") ?? []).join() === "TS1448" && !/only under isolatedModules/.test(reexportVerbatim.out), reexportVerbatim.out);

// --watch: each rebuild runs the split check on the files as they are, so the first build reports and a fix clears it
// without a restart
(async () => {
  const { spawn } = require("node:child_process");
  run({ extra: { checkJs: true }, files: { "main.rx": "export n = 1\n", "host.ts": `import { area } from "split";\nexport const n = area(1, 2);\n`, "unused.js": unusedJs["unused.js"] } });
  const child = spawn(process.execPath, [path.join(__dirname, "../bin/tsc.js"), "--watch", "--preserveWatchOutput"], { cwd: ws });
  let out = "";
  child.stdout.on("data", d => out += d); child.stderr.on("data", d => out += d);
  const builds = () => out.split(/Watching for file changes\./).length - 1;
  const until = (n, ms = 60000) => new Promise(done => { const t0 = Date.now(); const tick = () => builds() >= n || Date.now() - t0 > ms ? done(builds() >= n) : setTimeout(tick, 100); tick(); });
  try {
    const first = await until(1);
    const firstOut = out;
    check("--watch: the first build reports the split host errors (a TypeScript file's value read, a checked .js file's unused import)",
      first && /host\.ts:2:\d+ - error TS1362: .*split package/.test(firstOut) && /unused\.js:1:10 - error TS1485/.test(firstOut) && /Found 2 ReactiveScript errors\./.test(firstOut), firstOut);
    fs.writeFileSync(path.join(ws, "host.ts"), `import make from "split";\nexport const n = make;\n`);
    fs.writeFileSync(path.join(ws, "unused.js"), `import make from "split2";\nexport const f = make;\n`);
    const second = await until(2);
    const after = out.slice(firstOut.length);
    check("--watch: after the fix, the rebuild reports none, without a restart", second && !/split package|ReactiveScript error/.test(after), after);
  } finally { child.kill(); }
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
