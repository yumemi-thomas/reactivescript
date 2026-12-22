// Keep the SDK, the CLI and the editor on the same native executable.
const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");
const { createRequire } = require("node:module");

let loaded;
function backend() {
  if (loaded) return loaded;
  const local = process.env.RX_TSRS_SDK;
  const sdk = local ? createRequire(path.resolve(local, "package.json")) : require;
  const pkg = sdk("tsrs/package.json");
  const commit = "715a8bf8d11b6ffac48be74167ea8caefa09e7a7";
  const revision = local ? JSON.parse(fs.readFileSync(path.resolve(local, "UPSTREAM.json"), "utf8")).commit : sdk("tsrs").typescriptCommit;
  if (revision !== commit || (!local && pkg.version !== "7.1.0")) throw Error("incompatible tsrs SDK");
  if (process.env.TSRS_BINARY && !path.isAbsolute(process.env.TSRS_BINARY)) throw Error("TSRS_BINARY must be absolute");
  const root = path.dirname(sdk.resolve("tsrs/package.json"));
  const binary = sdk(path.join(root, "lib/getExePath.js")).default({
    fs, path, module: require("node:module"), url: require("node:url"),
  });
  const info = execFileSync(binary, ["--version"], { encoding: "utf8", timeout: 5000, stdio: ["ignore", "pipe", "pipe"] });
  if (!info.includes("(tsrs 7.1.0, microsoft/TypeScript@" + commit.slice(0, 12) + ")")) throw Error("incompatible tsrs binary");
  return loaded = { ...sdk("tsrs/sync"), ...sdk("tsrs/fs"), ...sdk("tsrs/ast"), binary };
}

function nearest(dir, name = "tsconfig.json") {
  for (;;) {
    const file = path.join(dir, name);
    if (fs.existsSync(file)) return file;
    if (dir === path.dirname(dir)) return;
    dir = path.dirname(dir);
  }
}

// The wrapper owns this mapper. Never opt a project's other mapper commands
// into execution just because the RX wrapper was selected.
function mappedConfig(cfg, raw, mapper, overrides = {}) {
  let pkg = path.relative(path.dirname(cfg), mapper).replaceAll("\\", "/");
  if (!pkg.startsWith(".") && !path.isAbsolute(pkg)) pkg = "./" + pkg;
  return { ...raw, compilerOptions: { ...raw.compilerOptions, ...overrides, allowArbitraryExtensions: true },
    contentMappers: [{ package: pkg, extensions: [".rx"], options: { report: false } }] };
}

module.exports = { backend, nearest, mappedConfig };

// Syntax-only consumers use decoded trees, which remain readable when the
// remote lease is released. No project or user code is loaded to parse JS.
let parser;
function parse(file, text, scriptKind) {
  if (!parser) {
    parser = new (backend().API)();
    process.once("exit", () => parser.close());
  }
  const lease = parser.createSourceFile(path.resolve(file), text, { scriptKind });
  try { return lease.sourceFile; }
  finally { lease.dispose(); }
}
module.exports.parse = parse;
