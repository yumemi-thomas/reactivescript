// Compare the default CLI with input recording for the Vite gate and with standalone native tsrs.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const os = require("node:os");
const { spawnSync } = require("node:child_process");
const { fixture, config } = require("../../../scripts/tsrs-probe.cjs");
const cli = path.resolve(__dirname, "../bin/tsc.js");


function project(variant, run) {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "rx-tsrs-test-"));
  try {
    fixture(cwd, variant);
    const put = (name, text) => {
      const file = path.join(cwd, name);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, text);
    };
    const pkg = "node_modules/probe-lib/";
    function pair(label, status, expected, { flags = [], backendError = false, env = {} } = {}) {
      const check = args => spawnSync(process.execPath, [cli, ...args, ...flags, "--pretty", "false", "-p", "."],
        { cwd, encoding: "utf8", timeout: 30000, env: { ...process.env, RX_TSRS_TRACE: "1", ...env } });
      const got = check([]);
      const record = path.join(cwd, "inputs.json");
      const oracle = check(["--rx-tsrs", "--rx-inputs", record]);
      if (!backendError) {
        const { files } = JSON.parse(fs.readFileSync(record, "utf8"));
        assert.ok(Object.keys(files).some(f => f.endsWith("main.rx")), label + ": missing RX input");
      }
      assert.equal(oracle.status, status, label + ": " + oracle.stdout + oracle.stderr);
      assert.equal(got.status, status, label + ": " + got.stdout + got.stderr);
      if (!backendError) assert.match(got.stderr, /tsrs 7.1.0 content mapper \+ host, TS6 loaded=false/);
      assert.match(got.stdout, expected);
      assert.equal(got.stdout, oracle.stdout, label);
      assert.ok(!fs.existsSync(path.join(cwd, "main.rx.tsx")));
      console.log("✓ " + label);
    }
    run({ cwd, put, pkg, pair, remove: name => fs.unlinkSync(path.join(cwd, name)) });
  } finally { fs.rmSync(cwd, { recursive: true, force: true }); }
}

project("host", ({ pair, cwd }) => {
  pair("missing SDK fails closed", 70, /Cannot find module|ENOENT/, {
    env: { RX_TSRS_SDK: path.join(cwd, "absent") }, backendError: true,
  });
});
{
  project("valid", ({ pair, put, pkg, cwd }) => {
    pair("installed package", 0, /^$/);
    pair("compiler option overrides", 0, /^$/, { flags: ["--lib", "es2022,dom", "-t", "es2022"] });
    const noFlags = spawnSync(process.execPath, [cli], { cwd, encoding: "utf8" });
    assert.equal(noFlags.status, 0, noFlags.stdout + noFlags.stderr);
    const native = require("../src/native.js").backend();
    const mapper = path.relative(fs.realpathSync(cwd), path.resolve(__dirname, "..")).replaceAll("\\", "/");
    put("tsconfig.json", JSON.stringify({ ...config, contentMappers: [{ package: mapper }],
      compilerOptions: { ...config.compilerOptions, allowArbitraryExtensions: true, customConditions: ["rx-projection"] } }));
    const direct = () => spawnSync(native.binary, ["--runExternalCode", "--pretty", "false", "-p", "."], { cwd, encoding: "utf8" });
    const directOk = direct(); assert.equal(directOk.status, 0, directOk.stdout + directOk.stderr);
    const original = fs.readFileSync(path.join(cwd, "main.rx"), "utf8");
    put("main.rx", original.replace("cost(2)", 'cost("bad")').replace("<p>", "<p>🌱 "));
    const directError = direct();
    assert.match(directError.stdout, /main\.rx\(3,\d+\): error TS2345/);
    const wrapped = spawnSync(process.execPath, [cli, "--pretty", "false"], { cwd, encoding: "utf8" });
    assert.equal(wrapped.stdout, directError.stdout);
    put("main.rx", "export fn broken( {");
    assert.match(direct().stdout, /PARSE/);
    put("main.rx", original);
    put("tsconfig.json", JSON.stringify(config));
    pair("strict rows", 1, /UNVERIFIED_ROW/, { flags: ["--rx-strict"] });
    put(pkg + "index.d.rx", "//@ for probe-lib ^2.0.0\nexport pure fn cost(x: number): number\n");
    pair("version pin", 1, /DECLARATION_VERSION/);
    put(pkg + "index.d.rx", "export pure fn cost(x: number): number\n");
    put(pkg + "host.d.ts", "export declare function cost(x: string | number): 1;");
    pair("broader input, narrower output", 0, /^$/);
    put(pkg + "host.d.ts", "export declare function cost(x: 1): number;");
    pair("narrower input", 1, /DECLARATION_MISMATCH: cost/);
    put(pkg + "host.d.ts", "export declare function other(x: number): number;");
    pair("missing export", 1, /DECLARATION_MISMATCH: cost/);
    put(pkg + "index.d.rx", "export pure fn cost(...)\n");
    pair("signature overlay still catches missing exports", 1, /DECLARATION_MISMATCH/);
  });
  project("host", ({ pair, put }) => {
    pair("projection types cannot mask a wrong result", 1, /index\.d\.rx:1:1 - error DECLARATION_MISMATCH/);
    put("tsconfig.json", JSON.stringify({ ...config, compilerOptions: { ...config.compilerOptions, customConditions: ["rx-projection"] } }));
    pair("explicit projection condition cannot leak into TY-6", 1, /DECLARATION_MISMATCH/);
    pair("incompatible binary fails closed", 70, /incompatible tsrs binary/, { env: { TSRS_BINARY: process.execPath }, backendError: true });
    put("tsconfig.json", JSON.stringify({ ...config, compilerOptions: { ...config.compilerOptions, baseUrl: ".", ignoreDeprecations: "6.0" } }));
    pair("show the boundary error first and keep the invalid configuration", 2,
      /DECLARATION_MISMATCH: cost[\s\S]*tsconfig\.json.*TS5102: Option 'baseUrl'/);
  });
  project("valid", ({ pair, put, pkg }) => {
    put(pkg + "package.json", JSON.stringify({ name: "probe-lib", types: "./index.d.ts", main: "./index.js" }));
    put(pkg + "index.d.ts", 'export { cost } from "conditional-kit";');
    const kit = "node_modules/conditional-kit/";
    put(kit + "package.json", JSON.stringify({ name: "conditional-kit", exports: { "rx-projection": "./rx.d.ts", types: "./plain.d.ts" } }));
    put(kit + "rx.d.ts", "export declare function cost(x: number): number;");
    put(kit + "plain.d.ts", "export declare function cost(x: string): number;");
    pair("same barrel, different nested export conditions", 1, /DECLARATION_MISMATCH: cost/);
    put(kit + "plain.d.ts", "export declare function cost(x: number): number;");
    pair("repaired barrel, unchanged version", 0, /^$/);
    put(kit + "package.json", JSON.stringify({ name: "conditional-kit", exports: { "types@>=7": "./rx.d.ts", types: "./plain.d.ts" } }));
    put(kit + "plain.d.ts", "export declare function cost(x: string): number;");
    pair("version-dependent resolution selects the TS7 entry", 0, /^$/);
  });
  project("virtual", ({ pair, put, pkg, remove }) => {
    pair("virtual declaration beside JS", 0, /^$/);
    remove(pkg + "index.d.rx");
    put(pkg + "package.json", JSON.stringify({ name: "probe-lib", main: "index.js" }));
    put("rx-types/probe-lib.d.rx", "export pure fn cost(x: number): number\n");
    pair("virtual @types from rx-types", 0, /^$/);
    put("main.rx", 'import { cost } from "probe-lib"\nexport default component App() { <p>🌱 {cost("x")}</p> }');
    pair("UTF-16 position on a virtual call", 2, /main\.rx\(2,\d+\): error TS2345/);
    put(pkg + "index.d.ts", "export declare function cost(x: string): number;");
    pair("real types supersede virtual types", 1, /DECLARATION_MISMATCH/);
  });
  project("parse", ({ pair }) => pair("parse refusal", 1, /error PARSE/));
  project("valid", ({ pair, put, remove, pkg, cwd }) => {
    put("main.rx", 'import { cost } from "probe-lib"\nexport default component App() { <button onClick={() => { cost(2) }}>Go</button> }');
    remove(pkg + "index.d.rx");
    pair("fresh draft", 0, /^$/);
    const draft = path.join(cwd, "node_modules/.rx-types/probe-lib.d.rx");
    assert.match(fs.readFileSync(draft, "utf8"), /cost\(x: number\)/);
    for (const f of ["index.d.ts", "host.d.ts"]) put(pkg + f, "export declare function cost(x: string): number;");
    pair("refresh draft after same-version edit", 2, /error TS2345/);
    assert.match(fs.readFileSync(draft, "utf8"), /cost\(x: string\)/);
  });
  project("valid", ({ pair, put, pkg }) => {
    put("main.rx", 'import { value } from "./lib.rx"\nexport default component App() { <p>{value("bad")}</p> }');
    put("lib.rx", "export fn value(x: number) => x\n");
    pair("second RX module", 2, /main\.rx\(2,\d+\): error TS2345/);
    put("tsconfig.json", JSON.stringify({ ...config, include: ["**/*.rx"] }));
    pair("recursive RX roots", 2, /TS2345/);
    put("main.rx", 'import { k } from "./side.js"\nexport n = k + 1\n');
    put("side.ts", 'import { cost } from "probe-lib";\nexport const k = cost(1);\n');
    put(pkg + "host.d.ts", 'export type { cost } from "./index.js";');
    pair("local split host reached from RX", 1, /TS1362.*G9/);
    put("tsconfig.json", JSON.stringify({ ...config, include: ["*.rx", "*.ts"] }));
    pair("mixed host roots use the mapper", 1, /TS1362.*G9/);
  });
}
