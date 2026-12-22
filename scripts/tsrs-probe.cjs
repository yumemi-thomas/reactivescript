// Compare the published mapper protocol in native tsrs with the complete RX gate.
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawnSync } = require("node:child_process");
const { createRequire } = require("node:module");
const root = path.resolve(__dirname, "..");
const server = createRequire(path.join(root, "tooling/rx-language-server/package.json"));
const config = {
  compilerOptions: { strict: true, noEmit: true, skipLibCheck: true, allowJs: true,
    target: "ES2022", module: "ESNext", moduleResolution: "Bundler", jsx: "preserve",
    jsxImportSource: "@solidjs/web", types: [] },
  include: ["*.rx"],
};
function run(cmd, args, cwd) {
  const t = performance.now();
  const r = spawnSync(cmd, args, { cwd, encoding: "utf8", timeout: 30000 });
  if (r.error || r.signal || ![0, 1, 2].includes(r.status)) throw r.error ?? Error(r.stderr || r.stdout || r.signal);
  return { ms: performance.now() - t, status: r.status, out: r.stdout + r.stderr };
}

function fixture(dir, variant) {
  fs.writeFileSync(path.join(dir, ".probe"), "RX fixture");
  fs.writeFileSync(path.join(dir, "tsconfig.json"), JSON.stringify(config));
  fs.writeFileSync(path.join(dir, "package.json"), '{"private":true,"type":"module"}');
  const pkg = path.join(dir, "node_modules/probe-lib");
  fs.mkdirSync(pkg, { recursive: true });
  for (const name of ["solid-js", "@solidjs"]) fs.symlinkSync(path.join(root, "runtime/node_modules", name), path.join(dir, "node_modules", name), "dir");
  fs.writeFileSync(path.join(pkg, "package.json"), JSON.stringify({ name: "probe-lib", version: "1.0.0",
    exports: { ".": { "rx-projection": "./index.d.ts", types: "./host.d.ts", default: "./index.js" } } }));
  fs.writeFileSync(path.join(pkg, "index.js"), "export const cost = x => x;");
  fs.writeFileSync(path.join(pkg, "index.d.rx"), "export pure fn cost(x: number): number\n");
  const types = "export declare function cost(x: number): number;\n";
  fs.writeFileSync(path.join(pkg, "index.d.ts"), types);
  fs.writeFileSync(path.join(pkg, "host.d.ts"), variant === "host" ? types.replace(": number;", ": string;") : types);
  if (variant === "virtual") {
    fs.unlinkSync(path.join(pkg, "index.d.ts"));
    fs.unlinkSync(path.join(pkg, "host.d.ts"));
  }
  fs.writeFileSync(path.join(dir, "main.rx"), 'import { cost } from "probe-lib"\nexport default component App() {\n  <p>{cost(' +
    (variant === "type" ? '"bad"' : "2") + ')}</p>\n}\n' + (variant === "parse" ? "export fn broken( {\n" : ""));
}

if (require.main === module) {
  if (process.argv.length !== 3) throw Error("usage: node scripts/tsrs-probe.cjs /path/to/tsrs");
  const exe = fs.realpathSync(process.argv[2]);
  process.env.TSRS_BINARY = exe;
  const mapper = path.dirname(server.resolve("./package.json"));
  for (const variant of ["valid", "type", "host", "parse", "virtual"]) {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "rx-tsrs-")));
    try {
      fixture(dir, variant);
      const args = ["--pretty", "false", "-p", "."];
      const wrapped = run(process.execPath, [server.resolve("./bin/tsc.js"), ...args], dir);
      fs.writeFileSync(path.join(dir, "tsconfig.json"), JSON.stringify({
        ...config, contentMappers: [{ package: path.relative(dir, mapper).replaceAll("\\", "/") }],
        compilerOptions: { ...config.compilerOptions, allowArbitraryExtensions: true, customConditions: ["rx-projection"] },
      }));
      const direct = run(exe, ["--runExternalCode", ...args], dir);
      console.log(JSON.stringify({ variant, direct, wrapped }));
      if (!!wrapped.status !== ["type", "host", "parse"].includes(variant) ||
          !!direct.status !== ["type", "parse", "virtual"].includes(variant) ||
          (variant === "type" && (!direct.out.includes("TS2345") || direct.out !== wrapped.out)) ||
          (variant === "host" && !wrapped.out.includes("DECLARATION_MISMATCH")) ||
          (variant === "parse" && ![direct, wrapped].every(r => r.out.includes("PARSE"))) ||
          (variant === "virtual" && !/TS(7016|2307)/.test(direct.out))) process.exitCode = 1;
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  }
}
module.exports = { config, fixture };
