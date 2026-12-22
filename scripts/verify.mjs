// Local development rounds. See CONTRIBUTING.md for coverage and prerequisites.
import { spawn, execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readlinkSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const server = "tooling/rx-language-server";
const chains = [["tanstack-solid-query", "tanstack-solid-router"], ["solid-primitives", "kobalte"], ["formisch"], ["ui-sdk"]];
const ports = chains.flat();
const state = join(root, "compiler/target/verify");
const checkpoint = join(state, "inputs.json");

// Compare worktree bytes with the last successful round, even on a dirty branch.
// Never infer freshness from a git revision, index, size or mtime.
export function inputs(cwd) {
  const files = execFileSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--",
    ".github", ".gitignore", "README.md", "scripts", "compiler", "ref", "runtime", "scenarios", "examples", "packages",
    "guide", "spec", "tooling", "ports", "bench", "eval/micro"], { cwd, encoding: "utf8", maxBuffer: 32 << 20 });
  const result = {};
  for (const name of files.split("\0").filter(Boolean).sort()) {
    const path = join(cwd, name);
    const st = lstatSync(path, { throwIfNoEntry: false });
    if (!st) continue;
    const hash = createHash("sha256").update(String(st.mode));
    if (st.isSymbolicLink()) hash.update(readlinkSync(path));
    if (st.isFile()) hash.update(readFileSync(path));
    result[name] = hash.digest("hex");
  }
  return result;
}

export function delta(before, after) {
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(k => before[k] !== after[k]);
}

export function plan(mode, changes) {
  const full = mode === "full";
  const touched = prefix => full || (mode === "targeted" && changes.some(f => f.startsWith(prefix)));
  const common = [".github/", ".gitignore", "scripts/"].some(touched);
  const core = common || touched("compiler/");
  const ref = core || ["ref/", "examples/", "scenarios/", "spec/"].some(touched);
  const runtime = core || ["runtime/", "ref/compile/", "packages/", "guide/"].some(touched);
  const editor = common || ["tooling/", "examples/shop/", "README.md"].some(touched);
  const bench = common || touched("bench/");
  const sharedPort = changes.some(f => f.startsWith("ports/") && !ports.includes(f.split("/")[1]));
  const selected = ports.filter(p => common || touched("ports/" + p + "/") || (mode === "targeted" && sharedPort));
  // Consumers read their dependency's dist. Each npm test builds its own package.
  const setup = ["cd compiler && cargo build --locked --release --bin rxc"];
  if (runtime || editor || bench || selected.length) {
    setup.push("cd compiler && cargo build --locked --release --lib --target wasm32-unknown-unknown",
      "npm --prefix compiler run build", "node runtime/build.mjs");
  }
  if (selected.length) setup.push("node ports/setup.mjs");
  const jobs = new Map();
  const add = (name, ...commands) => jobs.set(name, commands);
  const test = name => "node compiler/test/" + name + ".mjs";
  const ts = script => "cd ref && node --experimental-strip-types " + script;
  const crate = flags => ts(("crate.ts " + flags).trim());
  const browser = file => ts("--conditions=browser --conditions=development " + file);
  if (full) add("ssr", ts("ssr/run.ts"));
  if (full) {
    add("language", "npm --prefix " + server + " test", "RXC=$PWD/compiler/target/release/rxc node " + server + "/test/run.js");
  } else if (editor) {
    // Exercise the editor, CLI and declaration pipeline without the long watch
    // sequence on every edit. Always include directly edited suites.
    const names = new Set(["run", "incremental", "tsc", "tsrs", "refresh", "split", "overlay", "static"]);
    if (touched(server + "/src/watch") || touched(server + "/bin/tsc")) names.add("watch");
    for (const f of changes) {
      const test = /^tooling\/rx-language-server\/test\/([a-z-]+)\.js$/.exec(f);
      if (test && !["install", "browser", "client"].includes(test[1]) && existsSync(f)) names.add(test[1]);
    }
    for (const name of names) add("language-" + name, "node " + server + "/test/" + name + ".js");
  } else if (core || runtime) add("tsc", "node " + server + "/test/tsc.js");
  // Both programs recreate bench/.out/ws/node_modules/@reactivescript.
  if (bench) add("bench", "node bench/run.mjs --check --strict", ...(runtime ? [test("confined")] : []));
  if (common) add("verification", "node --test scripts/verify.test.mjs");
  if (full || touched("compiler/test/contracts")) add("contracts", test("contracts"));
  for (const chain of chains) {
    if (chain.some(p => selected.includes(p))) add(chain.join("+"), ...chain.map(p => "npm --prefix ports/" + p + " test"));
  }
  if (ref || touched("eval/micro/")) add("micro", "node --test eval/micro/bench.test.mjs eval/micro/pilot.test.mjs");
  if (ref) add("scenarios", ts("run.ts"));
  add("typecheck", "cd ref && node node_modules/tsrs/bin/tsrs -p tsconfig.src.json");
  add("focused", ts("focused.ts"));
  add("crate", crate(""));
  if (ref) {
    for (const flag of ["spa", "whole-program", "project", "editor", "lower"]) add(flag, crate("--" + flag));
    add("oracle", browser("oracle/run.ts"));
    add("compiled", browser("compile/run.ts"), browser("compile/rejection-control.ts"));
    add("types", ts("types/run.ts"));
    add("signatures", ts("signatures.ts"), crate("--signatures"));
    for (const name of ["equiv", "props", "soundness"]) add(name, ts(name + ".ts"));
  }
  if (core) {
    // its build links `rxc` again, and another group may be starting it
    setup.splice(1, 0, "cd compiler && cargo test --locked --release --no-run");
    add("cargo", "cd compiler && cargo test --locked --release", "cd compiler && cargo test --locked --release --test installed_types -- --ignored");
    add("safety", test("safety"), test("draft-callbacks"));
    add("roundtrip", test("roundtrip"));
    add("shapes", browser("shapes.ts"));
    add("overlaps", ...["", " --shapes"].map(a => "npm --prefix ref run -s overlaps --" + a));
  }
  if (runtime) {
    add("runtime", "npm --prefix runtime test", test("shared-pending"), test("reconcile"), test("kept-functions"));
    add("packages", test("packages"));
    add("libraries", ...["abi", "build-lib", "runtime-abi"].map(test));
    add("vite", ...["node", "drafts", "vite-cache"].map(test));
    add("edits", test("edits"), ...["1000 --controls", "500 5001 --prod", "1000 --record"].map(a => test("edits-schedules") + " " + a));
    if (!bench) add("confined", test("confined"));
    for (const name of ["ssr-setup-wait", "ssr-module-host", "ssr-text", "ssr-host-state", "ssr-held", "server-functions", "followup"]) add(name, test(name));
  }
  if (editor || runtime) add("browser-hosts", "node " + server + "/test/browser.js");
  if (full) {
    add("nodes", crate("--nodes"), crate("--nodes --lower"));
    add("type-words", crate("--types"), crate("--types --project"));
    add("cuts", ts("literals.ts"), crate("--requests ../compiler/target/verify/requests.json"),
      "node ref/cuts.ts compiler/target/release/rxc compiler/target/verify/requests.json");
    add("extended", ts("props.ts --extended"), ...[2, 3, 2027].map(s => ts("props.ts --extended --seed " + s + " --cases 10000")));
    add("handlers", ts("conform-controls.ts"), ts("handlers.ts"), ts("handlers.ts --seed 2 --cases 10000"), ts("handlers.ts --seed 3 --cases 10000 --modules"));
    add("shapes-long", ...[2, 3].map(s => browser(`shapes.ts --cases 400 --seed ${s}`)));
    add("overlaps-long", ...["--seed 2", "--seed 3 --shapes"].map(a => "npm --prefix ref run -s overlaps -- --cases 1500 " + a));
  }
  const alone = new Map();
  if (bench) alone.set("composition", ["RX_BROWSER=chromium node bench/misuse/apps/primitives/composition.mjs"]);
  if (ref) alone.set("bounds", [ts("bounds.ts")]);
  return { setup, jobs, alone };
}

async function main() {
  const [mode, option, ...extra] = process.argv.slice(2);
  const width = Number(process.env.RX_VERIFY_JOBS ?? 4);
  if (!["fast", "targeted", "full"].includes(mode) || (option && option !== "--plan") || extra.length ||
      !Number.isInteger(width) || width < 1 || width > 8) throw Error("usage: [RX_VERIFY_JOBS=1..8] node scripts/verify.mjs fast|targeted|full [--plan]");
  process.chdir(root);
  const started = performance.now();
  const before = inputs(root);
  const previous = mode === "targeted" && existsSync(checkpoint) ? JSON.parse(readFileSync(checkpoint)) : {};
  const changed = delta(previous, before);
  const { setup, jobs, alone } = plan(mode, changed);
  console.log(mode, mode === "targeted" ? changed.length + " changed inputs," : "", setup.length, "setup commands,", jobs.size + alone.size, "test groups");
  if (option) {
    for (const [name, cmds] of [["setup", setup], ...jobs, ...alone]) console.log(name, cmds.join("\n  "));
    return;
  }
  mkdirSync(state, { recursive: true });
  const lock = join(state, "running");
  writeFileSync(lock, String(process.pid), { flag: "wx" });
  const env = { ...process.env, CARGO_BUILD_JOBS: process.env.CARGO_BUILD_JOBS ?? "4", RX_BUILD_JOBS: "2" };
  // A filter or alternate binary from an individual repro must not weaken a round.
  for (const key of ["TSRS_BINARY", "RX_TSRS_SDK", "NO_BUILD", "SKIP_BUILD", "SKIP", "ONLY", "TYPES", "RXC", "RX_WASM", "RX_CRATE", "RX_BINDING",
    "RX_RUNTIME_DIST", "NO_HYDRATE", "SERVER", "SV_SCOPE", "CSR", "FOCUSED_BASELINE", "FOCUSED_BEFORE",
    "E4_ONLY", "E4_CASES", "E4_SEED", "PROPS_CASES", "PROPS_SEED", "PROPS_EXTENDED"]) delete env[key];
  env.RX_WASM = join(root, "compiler/target/wasm32-unknown-unknown/release/reactivescript.wasm");
  let commands = 0;
  const failed = [];
  async function run([name, cmds]) {
    const log = join(state, name + ".log");
    const start = performance.now();
    const fd = openSync(log, "w");
    try {
      for (const cmd of cmds) {
        commands++;
        writeFileSync(fd, "$ " + cmd + "\n");
        const status = await new Promise(resolve => {
          const p = spawn("sh", ["-c", cmd], { stdio: ["ignore", fd, fd], env });
          p.on("error", e => { console.error(e); resolve(1); });
          p.on("close", resolve);
        });
        if (status !== 0) { failed.push(name); break; }
      }
    } finally { closeSync(fd); }
    console.log(failed.includes(name) ? "FAIL " + log : "ok " + name, ((performance.now() - start) / 1000).toFixed(2) + "s");
  }
  try {
    await run(["setup", setup]);
    if (!failed.length) {
      env.NO_BUILD = "1";
      const queue = [...jobs];
      await Promise.all(Array.from({ length: width }, async () => { while (queue.length) await run(queue.shift()); }));
      for (const job of alone) await run(job);
    }
    const drift = delta(before, inputs(root));
    if (drift.length) throw Error("sources changed during verification, rerun: " + drift.slice(0, 10).join(", "));
    console.log(commands, "commands in", ((performance.now() - started) / 1000).toFixed(2) + "s");
    if (failed.length) throw Error("failed: " + failed.join(", "));
    if (mode !== "fast") {
      writeFileSync(checkpoint + ".tmp", JSON.stringify(before));
      renameSync(checkpoint + ".tmp", checkpoint);
    }
  } finally { rmSync(lock); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
