// Prove concrete ESM forwarding without executing the package, even for a
// declaration whose consumer has a different installation of that package.
const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { auditRows } = require("../src/strict");
const cwd = path.resolve(__dirname, "../.test/package-binding");
fs.rmSync(cwd, { recursive: true, force: true });
const file = name => path.join(cwd, name);
function write(name, text) {
  fs.mkdirSync(path.dirname(file(name)), { recursive: true });
  fs.writeFileSync(file(name), text);
}
const dep = "node_modules/@test/values/";
const original = { name: "@test/values", type: "module", version: "1.0.0",
  exports: { "./colors": { types: "./index.d.ts", default: "./index.js" } } };
const manifest = (changes = {}) => write(dep + "package.json", JSON.stringify({ ...original, ...changes }));
const declaration = 'export const red: typeof import("@test/values/colors").paint';
const direct = 'export { paint as red } from "@test/values/colors"';
const source = 'import { fill as color } from "./leaf.mjs"; export { color as paint };';
const leaf = 'throw new Error("package executed"); export function fill() {}';
const status = () => auditRows(file("host.d.rx"), [], true)[0];
const expect = expected => {
  const row = status();
  assert.equal(row.status, expected, JSON.stringify(row));
};
write("package.json", '{"type":"module"}');
write("host.d.rx", declaration);
write("host.js", direct);
manifest();
write(dep + "index.js", source);
write(dep + "index.d.ts", "export declare function paint(): void;");
write(dep + "leaf.mjs", leaf);
expect("static");
assert.match(status().static.reason, /named ESM re-export.*paint.*existence only/);
assert.equal(auditRows(file("host.d.rx"))[0].status, "missing");
const cli = spawnSync(process.execPath, [path.resolve(__dirname, "../bin/verify.js"), "--static", "host.d.rx"], { cwd, encoding: "utf8" });
assert.equal(cli.status, 0, cli.stderr);
assert.match(cli.stdout, /verified red/);
assert(!fs.existsSync(file("host.verified.json")));

// No version bump. Proof follows current package bytes on every check.
write(dep + "leaf.mjs", "export function other() {}");
expect("mismatch");
write(dep + "leaf.mjs", "export * from './missing.js'");
expect("missing");
write(dep + "leaf.mjs", "export { paint as fill } from './index.js'");
expect("missing");
write(dep + "leaf.mjs", "export var fill = make(); fill = somethingElse");
expect("missing");
write(dep + "leaf.mjs", "export var fill = make()");
expect("static");
write(dep + "leaf.mjs", leaf);

write("host.js", 'export { paint as red } from "./inner/bridge.js"');
write("inner/bridge.js", 'export { paint } from "@test/values/colors"');
expect("static");
write("inner/" + dep + "package.json", JSON.stringify(original));
write("inner/" + dep + "index.js", "export const paint = 42");
expect("missing");
write("host.js", direct);
expect("static");
write("host.js", 'export { blue as red } from "@test/values/colors"');
expect("missing");
write("host.js", 'import { paint } from "@test/values/colors"; export const red = paint;');
expect("missing");
write("host.js", direct);
write("host.d.rx", "export pure fn red(): number");
expect("missing");
write("host.d.rx", declaration);

// A type file, a condition-dependent entry, or an escaping path must never
// be mistaken for the specific runtime export.
for (const target of [
  { browser: "./browser.js", default: "./index.js" },
  { import: "./index.js", require: "./cjs.cjs" },
  { types: "./index.d.ts" }, ["./index.js"], "./index.d.ts", "./../index.js",
  "./missing.js", "./index.js?dev", "./node_modules/a.js", null,
]) {
  manifest({ exports: { "./colors": target } });
  expect("missing");
}
manifest({ type: "commonjs" });
expect("missing");
manifest({ exports: { "./*": "./index.js" } });
expect("missing");
manifest();
write(dep + "index.js", "export { fill as paint } from './nested/leaf.js'");
write(dep + "nested/leaf.js", leaf);
write(dep + "nested/package.json", '{"type":"commonjs"}');
expect("missing");
write(dep + "index.js", source);
write(dep + "package.json", "{");
expect("missing");
manifest();
write("package.json", JSON.stringify({ name: "@test/values", type: "module", exports: { "./colors": "./local.js" } }));
expect("missing");
console.log("✓ named package forwarding follows current ESM bindings and rejects ambiguous resolution");
