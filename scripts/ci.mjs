// The suites, one command, a summary with each step's time (CONTRIBUTING.md, *Faster runs*).
//   scripts/ci                     every job of .github/workflows that this machine can run, nothing kept from before (the run before a push)
//   scripts/ci --cached            the same, with results that nothing could have changed used again (scripts/lib/cache.mjs)
//   scripts/quick                  while working: both checkers and their parity over every program, the interpreter, the oracle,
//                                  the emitters, the crate's tests; in the browser, the programs whose compiled code is new
//   --only a,b | --skip a,b        the steps so named (a prefix will do), what they need built first included; --list names them
//   --jobs n                       (default: what is free of the machine's budget, scripts/lib/lock.mjs) processes at once (a suite that starts several counts as several); --keep-going is the default
// Logs and times: .out/ci (or --log <folder>). Exits 1 when a step fails; a step that cannot run here says why, and fails
// nothing.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { budget, cores, heavy } from "./lib/lock.mjs";

const repo = path.resolve(import.meta.dirname, ".."), args = process.argv.slice(2), flag = f => args.includes(f), opt = (f, d) => { const i = args.indexOf(f); return i < 0 ? d : args[i + 1]; };
const quick = flag("--quick"), cached = (quick || flag("--cached")) && !flag("--no-cache") && !process.env.CI && process.env.RX_NO_CACHE !== "1";
// quick: one lease of the machine's cores for the whole run (scripts/lib/lock.mjs), what its steps share — it waits at most
// 30 s for it, and then goes on with its share of what the others leave
const lease = quick && !flag("--list") ? await heavy("quick", { want: Number(opt("--jobs")) || budget(), wait: 30, log() {} }) : null;
const jobs = Math.max(1, Number(opt("--jobs")) || lease?.n || cores());
const solid = path.resolve(process.env.SOLID_NEXT || path.join(repo, "../solid-next"));
const LS = "tooling/rx-language-server";
const has = c => { try { execFileSync("sh", ["-c", `command -v ${c}`], { stdio: "ignore" }); return true; } catch { return false; } };
const targets = (() => { try { return execFileSync("rustup", ["target", "list", "--installed"], { encoding: "utf8" }).split("\n"); } catch { return []; } })();
const installed = (dir, lock = "package-lock.json") => { try { return statSync(path.join(repo, dir, "node_modules")).mtimeMs >= 0 && statSync(path.join(repo, dir, "node_modules/.package-lock.json")).mtimeMs >= statSync(path.join(repo, dir, lock)).mtimeMs; } catch { return false; } };
const ci = dir => quick && installed(dir) ? null : "npm ci --no-audit --no-fund";
const strip = "node --experimental-strip-types --no-warnings", crate = ["", "--spa", "--whole-program", "--lower", "--project", "--text", "--text --lower", "--text --project", "--lower --dev"];
// quick's builds: the profile `checks` (compiler/Cargo.toml) — incremental, the crate not optimised, its dependencies as they
// ship — one compilation of the crate under rxc, the tests and the binding (compiler/checks). Its tests run right after it
// (every cargo run puts target/checks/rxc in place again, a moment with no file there: what runs rxc waits for them), and
// the WebAssembly builds, whose files are elsewhere, beside what runs rxc. `--release`: the builds that ship.
const fast = quick && !flag("--release"), target = path.join(repo, "compiler/target"), profile = fast ? "checks" : "release", rxc = path.join(target, profile, "rxc");
const lib = { darwin: "librx_checks.dylib", win32: "rx_checks.dll" }[process.platform] ?? "librx_checks.so", binding = `compiler.${process.platform}-${process.arch}${{ linux: "-gnu", win32: "-msvc" }[process.platform] ?? ""}.node`;
const FAST = {
  crate: `cargo build --profile checks -p reactivescript -p rx-checks --lib --bins --tests && cp target/checks/${lib} ${binding}.new && { cmp -s ${binding}.new ${binding} && rm ${binding}.new || mv -f ${binding}.new ${binding}; }`,
  wasm: "CARGO_PROFILE_CHECKS_OPT_LEVEL=1 cargo build --profile checks -p reactivescript -p rx-words --lib --target wasm32-unknown-unknown",
  "cargo-test": "cargo test --profile checks -p reactivescript -p rx-checks",
};
// …and the cores they keep busy, as measured (one crate, incremental: what cargo can run at once is a few units), so that
// what does not wait for them runs beside them; `ref-crate` runs the built rxc, which the WebAssembly builds do not touch;
// `ref-ssr` mostly waits for frames (`waits`: it runs as many processes as quick has), and what it has to run again (a
// change of the runtime) runs beside the benchmark's
const FAST_N = { crate: 2, wasm: 3, "cargo-test": 2, "ref-crate": 4, "ref-ssr": 4 };
const napi = "npx napi build --platform --release --features node --manifest-path ./Cargo.toml -- --lib";
const pluginOf = () => process.env.SOLID_VITE_PLUGIN ? null : "SOLID_VITE_PLUGIN is not set (a Solid plugin with context.resolve: compiler/README.md)";

/** The language server's tests (its package.json's `npm test`), a suite cut in shards cut in as many as there are
 *  processes to run them (`words-cases --shard i/4`: each of four was the longest of them, alone). */
function lsTests() {
  const cmds = [...JSON.parse(readFileSync(path.join(repo, LS, "package.json"), "utf8")).scripts.test.matchAll(/"(node [^"]+)"/g)].map(m => m[1]), out = [];
  for (const c of cmds) {
    const m = /^(.*) --shard (\d+)\/(\d+)$/.exec(c); if (!m) { out.push(c); continue; }
    if (m[2] !== "1") continue;
    const n = Math.max(Number(m[3]), jobs); for (let i = 1; i <= n; i++) out.push(`${m[1]} --shard ${i}/${n}`);
  }
  return out;
}
/** The suites that use what `t-vite` installs under compiler/test/.out: the plugin, the router. */
const NEED_VITE = ["vite-types", "ssr-router", "vite-hosts", "vite-hot"];

/** The steps. `after`: what they need; `uses`: what two steps may not use at once — cargo's target folder, the bench's
 *  workspace, compiler/test/.out, the package's built files; `n`: how many processes it counts as (it is given that many; 0: one that mostly waits, on timers);
 *  `heavy`: several browsers, under the machine's lock (quick holds one lease for all of its steps); `eager` (quick): it starts while the steps that run take no more than half the cores, as the longest; `quick`: in the quick tier too; `not`: why it cannot run here. */
const steps = [
  { id: "npm-compiler", dir: "compiler", run: ci("compiler"), quick: true, skipQuietly: true },
  { id: "npm-runtime", dir: "runtime", run: ci("runtime"), quick: true, skipQuietly: true },
  { id: "npm-language-server", dir: LS, run: ci(LS), quick: true, skipQuietly: true },
  // (round H, re-check 18's C6: a fresh worktree has no ref/node_modules — Solid's packages at the pin, linked — and every
  // step that runs ref/ failed at once; each such step waits for this one, below)
  { id: "npm-ref", dir: "ref", run: ci("ref"), quick: true, skipQuietly: true },
  { id: "crate", dir: "compiler", run: "cargo build --release", uses: ["cargo"], n: jobs, quick: true },
  { id: "wasm", dir: "compiler", run: "cargo build --lib --release --target wasm32-unknown-unknown && cargo build -p rx-words --release --target wasm32-unknown-unknown", uses: ["cargo"], n: jobs, after: ["crate"], quick: true, not: () => targets.includes("wasm32-unknown-unknown") ? null : "no wasm32-unknown-unknown target (rustup target add)" },
  { id: "cargo-test", dir: "compiler", run: "cargo test --release", uses: ["cargo"], n: jobs, after: ["wasm"], quick: true },
  { id: "node-build", dir: "compiler", run: napi, uses: ["cargo", "binding"], n: jobs, after: ["npm-compiler", "cargo-test"], quick: true },
  { id: "runtime", dir: "runtime", run: "npm run -s build", after: ["npm-runtime"], quick: true },
  { id: "runtime-test", dir: "runtime", run: "npm test && npm pack --silent && rm -f *.tgz && node test.mjs", after: ["runtime", "node-build"], uses: ["binding-read"], quick: true },
  // the peer range against npm's newest Solid (runtime/npm.mjs): the same test, on a release
  { id: "runtime-npm", dir: "runtime", run: "node npm.mjs", after: ["runtime-test"], uses: ["binding-read"] },
  { id: "names", dir: ".", run: `${strip} compiler/test/names.mjs`, after: ["crate", "cargo-test"], quick: true },
  { id: "spellings", dir: ".", run: `${strip} ref/spellings.ts`, after: ["crate", "cargo-test"], quick: true },   // 02 W-1a, C-3: one mistake through many forms of JavaScript, generated; each refused by both checkers, and the same forms around what is the program's own accepted
  { id: "aliases", dir: ".", run: `${strip} compiler/test/aliases.mjs`, after: ["crate", "cargo-test"], quick: true },   // 09 MO-8x
  { id: "dev", dir: ".", run: "node compiler/test/dev.mjs", after: ["crate", "node-build"], uses: ["binding-read"], quick: true },   // 14 DEV-1, DEV-2
  { id: "spec-refs", dir: ".", run: "node scripts/spec-refs.mjs", quick: true },
  { id: "structure", dir: ".", run: "node scripts/structure.mjs && node scripts/structure.test.mjs", quick: true },   // 11 CP-9: compiler/src's layering and file sizes, a ratchet
  { id: "tools", dir: ".", run: "node scripts/lock.test.mjs && node scripts/cache.test.mjs" },
  { id: "tools-worker", dir: ".", run: "node scripts/tools.test.mjs", after: ["wasm", "npm-language-server"] },
  { id: "ref-run", dir: "ref", run: "npm test -s", quick: true },
  { id: "ref-anchors", dir: "ref", run: "node --experimental-strip-types anchors/run.ts", quick: true },   // spec/99: every code's anchor, held to ref/anchors/cases.json (the crate: compiler/tests/positions.rs)
  { id: "ref-oracle", dir: "ref", run: "npm run -s oracle", n: 0, quick: true },
  { id: "ref-compiled", dir: "ref", run: "npm run -s compiled", n: 0, quick: true },
  { id: "ref-compiled-crate", dir: "ref", run: "RX_CRATE=1 npm run -s compiled", n: 0, after: ["crate", "cargo-test"], quick: true, only: "quick" },
  { id: "ref-types", dir: "ref", run: "npm run -s types", after: ["npm-language-server"], quick: true },
  { id: "ref-crate", dir: "ref", run: `node ../scripts/parallel.mjs ${crate.map(c => `"npm run -s crate -- ${c}"`).join(" ")}`, after: ["node-build"], uses: ["cargo"], n: jobs, quick: true },
  { id: "ref-ssr", dir: "ref", run: "npm run -s ssr", n: jobs, heavy: true, quick: true, waits: true },
  { id: "ref-compiled-dev", dir: "ref", run: "RX_DEV=1 npm run -s compiled", n: 0 },   // 14 DEV-4b: every scenario on the development lowering
  { id: "ref-ssr-dev", dir: "ref", run: "RX_DEV=1 npm run -s ssr", n: jobs, heavy: true, waits: true, after: ["ref-ssr"] },   // 14 DEV-4b: a development client hydrates the production server's output
  { id: "test262", dir: ".", run: "node --max-old-space-size=2048 ref/test262/run.mjs", after: ["crate", "cargo-test", "bench-install"], n: 2, quick: true },   // the expressions .rx lexes itself, against test262 (ref/test262/README.md): expected failures only shrink
  { id: "syntax", dir: ".", run: "node --experimental-strip-types --no-warnings ref/syntax/run.mjs --check", after: ["crate", "node-build"], quick: true },   // re-check 10's A (2026-12-05): every form the packages' own examples (ref/syntax/snippets.json) and ECMAScript (forms.json) use is read by both parsers or refused printing the .rx spelling — bare PARSEs a ratchet toward none (ref/syntax/expected.json)
  { id: "mutants", dir: ".", run: "node --max-old-space-size=2048 ref/mutants/run.mjs", after: ["crate", "cargo-test", "wasm", "bench-install", "npm-language-server"], n: 2, quick: true },   // the repository's programs broken a token at a time, through both implementations (ref/mutants/README.md): expected failures only shrink
  { id: "broken", dir: ".", run: "node --max-old-space-size=2048 ref/broken/run.mjs", after: ["crate", "cargo-test", "node-build", "npm-language-server"], uses: ["binding-read"], quick: true },   // what the importer of a broken module is told, on each surface (ref/broken/README.md): expected failures only shrink
  { id: "srcmap", dir: ".", run: "node --max-old-space-size=3072 ref/srcmap/run.mjs", after: ["crate", "cargo-test", "wasm", "runtime", "bench-install", "npm-language-server"], n: 2, quick: true },   // source maps check themselves: each identifier of the output on a .rx line that holds it, and runtime errors on their .rx line (ref/srcmap/README.md): expected failures only shrink
  { id: "drafts", dir: ".", run: "node compiler/test/drafts.mjs", after: ["crate", "cargo-test", "runtime"], quick: true },
  { id: "lib", dir: ".", run: "node compiler/test/lib.mjs", after: ["node-build"], uses: ["binding-read"], quick: true },
  { id: "bench-install", dir: ".", run: 'mkdir -p bench/.out/ws && cd bench/.out/ws && if cmp -s ../../package-lock.json node_modules/.installed-from-lock && cmp -s ../../package.json package.json; then echo installed; else cp ../../package.json ../../package-lock.json . && npm ci --no-audit --no-fund --legacy-peer-deps && cp package-lock.json node_modules/.installed-from-lock; fi', uses: ["ws"], quick: true },
  { id: "confined", dir: ".", run: "node compiler/test/confined.mjs", after: ["node-build", "bench-install", "runtime"], uses: ["ws"], quick: true },
  { id: "lending", dir: ".", run: "node compiler/test/lending.mjs", after: ["node-build", "bench-install", "runtime"], uses: ["ws"], quick: true },   // 02 W-1a (re-check 10's D, 2026-12-05): every way a value reaches JavaScript, given `peek(source)`, an equation and a record around a source — a plain value in both builds, the guard's error on a change in development (LEND_TOOLS=<checkout>: its positive control)
  { id: "loops", dir: ".", run: "node compiler/test/loops.mjs", after: ["node-build", "bench-install", "runtime", "generated"], uses: ["ws"], quick: true },   // 02 C-3c (2026-12-01): the nine effect loops C-3 cannot see (known limits R2, R3, R7, R11, R12, a false `handler`) — each opens, reports EFFECT_LOOP naming the effect, and leaves the page answering, in both builds; a timer's countdown, a popover that converges, the limit's 1,000 runs and a burst of 5,000 beside them (LOOP_TOOLS=<checkout>: its positive control — on eef62e69 every loop hangs production)
  { id: "aliasing", dir: ".", run: `${strip} ref/aliasing.ts`, after: ["crate", "cargo-test"], quick: true },   // 06 ST-2, ST-2d (2026-12-02, re-check 15's F-C; Simplify S1): a source's list or record kept elsewhere, then written each way — generated; ALIASED_STATE's printed copies pasted until accepted; the interpreter's frames, plain Solid's (the oracle) and every compiled runner's the same; no accepted keep shows a write (every whole kept copied, the same frames)
  // 06 ST-2, ST-2d, ST-4a (round H, re-check 18's F1; Simplify S1): sequences of keeps, writes and restores on keyed and
  // plain lists, drawn at random (a fixed seed, and 20 more per shape from a printed seed); each program checked, its
  // printed copies pasted until accepted, both checkers alike; held to plain Solid — the interpreter, the oracle and every
  // compiled runner, both builds, the same frames — and no accepted keep showing a write; then the same in Chromium
  { id: "sequences", dir: ".", run: `${strip} ref/sequences.ts --random 20`, after: ["crate", "cargo-test"], quick: true },
  { id: "sequences-browser", dir: ".", run: `${strip} compiler/test/sequences.mjs --random 20`, after: ["node-build", "bench-install", "runtime"], uses: ["ws"], quick: true },
  { id: "aliasing-browser", dir: ".", run: "node compiler/test/aliasing.mjs", after: ["node-build", "bench-install", "runtime"], uses: ["ws"], quick: true },   // the same in Chromium, both builds: the guide's undo, a history, a keyed undo, a local, an action's argument; ALIASED_STATE's copy pasted
  { id: "races", dir: ".", run: "node compiler/test/races.mjs", after: ["node-build", "bench-install", "runtime"], uses: ["ws"], quick: true },   // 06 AC-1l (2026-12-02, re-check 12's N12-1): an answer is written by the run that asked last, in both builds
  { id: "callbacks", dir: ".", run: "node compiler/test/callbacks.mjs", after: ["node-build", "bench-install", "runtime", "wasm", "npm-language-server"], uses: ["ws"], quick: true },   // 06 AC-1n (2026-12-02, re-check 15's F-A): a write in a callback a handler gives to `.then` or to a `handler` parameter refused alike, its printed form pasted, rx-tsc clean, the last click in both builds
  { id: "async-writers", dir: ".", run: "node compiler/test/async-writers.mjs", after: ["node-build", "bench-install", "runtime"], uses: ["ws"], quick: true },   // 06 AC-1m (2026-12-02, round D1): after an await, one family of runs writes a source — the nine shapes that ended on an older click refused alike, each printed fix right in both builds, the right shapes kept
  { id: "platform", dir: ".", run: "node compiler/test/platform.mjs", after: ["node-build", "bench-install", "runtime"], uses: ["ws"], quick: true },   // 10 SV-7f, 12 SF-5d (2026-12-02, round D1): rx-remaining's 30 handler lines with std/platform's printed import, the browser's own objects refused where nothing reads them again, run in both builds and on the server
  { id: "habits", dir: ".", run: "node compiler/test/habits.mjs", after: ["node-build", "bench-install", "runtime"], uses: ["ws"], quick: true },   // 07 (2026-12-02, round D1): TypeScript and Solid habits whose refusal printed nothing to write — each message's spelling pasted and run
  { id: "told", dir: ".", run: "node compiler/test/told.mjs", after: ["node-build", "bench-install", "runtime", "wasm", "npm-language-server", "generated"], uses: ["ws"], quick: true },   // re-check 12 and the cold start (2026-12-02): what both checkers and rx-tsc say of the programs they found said wrongly
  { id: "words-dev", dir: ".", run: "node compiler/test/words-dev.mjs", after: ["node-build", "bench-install", "runtime", "generated"], uses: ["ws"], quick: true },   // 09 MO-15a (2026-12-01): a row's word that states what is not so — handler, listener(…), instantiates, pure, import pure — told in a development build as FALSE_WORD, production unchanged; the same words where they are true, nothing said (WORDS_TOOLS=<checkout>: its positive control)
  { id: "corpus", dir: ".", run: `${strip} compiler/test/corpus.mjs --check`, after: ["bench", "crate", "node-build", "runtime", "wasm", "npm-language-server"], uses: ["ws"], quick: true },   // 99 (2026-12-04, re-check 9): every row of the benchmark's declarations, the shapes that meet each declaration's refusal, each printed spelling pasted as printed; a sample run in Chromium (compiler/test/corpus.json, a ratchet)
  { id: "pasted", dir: ".", run: "node compiler/test/pasted.mjs", after: ["node-build", "bench-install", "runtime", "wasm", "npm-language-server"], uses: ["ws"], quick: true },   // 99 (2026-12-02): each refusal message the seventh review's apps met, its spelling pasted as printed, accepted and run
  { id: "runtime-resolve", dir: ".", run: "node compiler/test/runtime-resolve.mjs", after: ["node-build", "bench-install", "runtime"], uses: ["ws", "binding-read"] },
  { id: "leaks", dir: ".", run: "node compiler/test/leaks.mjs", after: ["node-build", "bench-install", "runtime"], uses: ["ws", "binding-read"] },
  { id: "js-host", dir: ".", run: "node compiler/test/js-host.mjs", after: ["node-build", "bench-install", "runtime"], uses: ["ws", "binding-read"] },
  // 12 SF-7a: server fns in Vite — refused with the plugin's pass off, never in a client bundle, a request's own app
  { id: "server-fns", dir: ".", run: "node compiler/test/server-fns.mjs", after: ["node-build", "bench-install", "runtime", "npm-language-server"], uses: ["ws", "binding-read"] },
  { id: "rows", dir: ".", run: "node compiler/test/rows.mjs", after: ["node-build", "bench-install", "runtime"], uses: ["ws", "binding-read"], quick: true },
  // 11 CP-8g: the benchmark's programs type-checked by tsrs through the crate's content mapper, against rx-tsc
  { id: "mapper", dir: ".", run: "node --max-old-space-size=2048 bench/mapper.mjs", after: ["crate", "wasm", "node-build", "bench-install", "runtime", "npm-language-server"], uses: ["ws", "binding-read"] },
  { id: "measure", dir: ".", run: "node bench/measure.test.mjs", after: ["wasm", "npm-language-server"], quick: true },
  { id: "generated", dir: ".", run: `${strip} bench/generated.mjs`, after: ["wasm", "node-build", "bench-install", "runtime", "npm-language-server"], uses: ["ws"], n: jobs, heavy: true },
  // the tasks and the coverage suite, in one pool (CI runs them apart: --tasks-only, --coverage-only, --shard)
  { id: "bench", dir: ".", run: "node bench/run.mjs --check --strict", after: ["generated", "confined", "wasm", "npm-language-server", "runtime"], uses: ["ws", "binding-read"], n: jobs, heavy: true, quick: true, eager: true },
  { id: "drafts-complete", dir: ".", run: "node bench/drafts-complete.mjs --check", after: ["bench"], uses: ["ws"] },   // 09 MO-8l (re-check 10's C, 2026-12-05): every export of every package the benchmark installs has a row in its draft or a reason the draft says (bench/drafts-complete.json, a ratchet)
  { id: "tree-sitter", dir: "tooling/tree-sitter-rx", run: "pnpm install --frozen-lockfile && pnpm run generate && git diff --exit-code -- src/ && pnpm test && pnpm run parse:repo && pnpm run query -- ../../examples/*.rx > /dev/null", not: () => has("pnpm") ? null : "no pnpm" },
  // (its suites ask the crate through the Node-API build where it is the WebAssembly build's twin — `node-build` is before
  // them — then test/run.js through `rxc serve` and through the WebAssembly build alone, as an editor with no compiler installed)
  { id: "editor-ls", dir: LS, run: `node ../../scripts/parallel.mjs ${lsTests().map(c => JSON.stringify(c)).join(" ")} && RXC=${rxc} node test/run.js && RX_NATIVE=0 node test/run.js`, after: ["npm-language-server", "wasm", "crate", "runtime", "node-build"], n: jobs },
  { id: "editor-vscode", dir: "tooling/vscode-rx", run: "npm ci --no-audit --no-fund && npm run package && SERVER=dist/server.js node ../rx-language-server/test/run.js && rm -f *.vsix", after: ["editor-ls"], uses: ["ls-pack"] },
  { id: "editor-pack", dir: LS, run: "npm pack --silent && rm -f *.tgz", after: ["wasm", "editor-vscode"], uses: ["ls-pack"] },
  ...["vite-gate", "vite-types", "vite", "wardic", "formisch", "ssr-router", "start", "vite-hot"].map(t => ({ id: `t-${t}`, dir: ".", run: t === "vite" ? `node compiler/test/vite.mjs --install && node scripts/parallel.mjs ${[1, 2, 3].map(i => `"node compiler/test/vite.mjs --shard ${i}/3"`).join(" ")}` : `node compiler/test/${t}.mjs`, after: ["node-build", "runtime", "npm-language-server", ...(NEED_VITE.includes(t) ? ["t-vite"] : [])], uses: ["binding-read"], n: t === "vite" ? jobs : 1, heavy: t === "vite" })),
  ...["vite-hosts", "vite-watch"].map(t => ({ id: `t-${t}`, dir: ".", run: `node compiler/test/${t}.mjs`, after: ["node-build", "runtime", ...(NEED_VITE.includes(t) ? ["t-vite"] : [])], uses: ["binding-read"], not: pluginOf })),
  { id: "proposals", dir: ".", run: "node proposals/check.mjs", after: ["node-build", "runtime", "npm-language-server"], uses: [], n: jobs, heavy: true },
  // the package as it is published, last: these write over the binding the suites above have loaded
  { id: "node-darwin", dir: "compiler", run: 'RUSTC="$(rustup which rustc)" npx napi build --platform --release --strip --features node --target aarch64-apple-darwin --manifest-path ./Cargo.toml -- --lib && npm test -s', uses: ["cargo", "binding"], n: jobs, last: true, not: () => process.platform === "darwin" && process.arch === "arm64" ? null : "another platform" },
  { id: "node-wasi", dir: "compiler", run: 'RUSTC="$(rustup which rustc)" npx napi build --platform --release --strip --features node --target wasm32-wasip1-threads --manifest-path ./Cargo.toml -- --lib && NAPI_RS_FORCE_WASI=1 npm test -s', uses: ["cargo", "binding"], n: jobs, last: true, not: () => targets.includes("wasm32-wasip1-threads") ? null : "no wasm32-wasip1-threads target" },
  { id: "win-check", dir: "compiler", run: "cargo check --release --features node --lib --target x86_64-pc-windows-msvc", uses: ["cargo"], n: jobs, last: true, not: () => targets.includes("x86_64-pc-windows-msvc") ? null : "no x86_64-pc-windows-msvc target" },
].map(s => !fast ? s : { ...s, run: s.id === "node-build" ? null : FAST[s.id] ?? s.run, n: FAST_N[s.id] ?? s.n, uses: s.id === "ref-crate" ? [] : s.uses, after: s.id === "cargo-test" ? ["crate"] : s.id === "wasm" ? ["cargo-test"] : s.after?.flatMap(d => d === "node-build" ? ["crate", "cargo-test"] : [d]) }).filter(s => s.run !== null && (quick ? s.quick : s.only !== "quick"));
// (round H, re-check 18's C6) every step that runs ref/ — its folder, or a script of it — waits for ref/'s own install
for (const s of steps) if (s.id !== "npm-ref" && s.run && (s.dir === "ref" || /(^|[\s"'])ref\//.test(s.run))) s.after = [...new Set([...(s.after ?? []), "npm-ref"])];
if (flag("--list")) { for (const s of steps) console.log(s.id); process.exit(0); }
const names = s => (opt(s, "") || "").split(",").filter(Boolean), only = names("--only"), skip = names("--skip"), byId = new Map(steps.map(s => [s.id, s]));
let chosen = new Set(steps.map(s => s.id).filter(id => (!only.length || only.some(o => id.startsWith(o))) && !skip.some(o => id.startsWith(o))));
const need = id => { for (const d of byId.get(id)?.after ?? []) if (byId.has(d) && !skip.some(o => d.startsWith(o)) && !chosen.has(d)) { if (!/^(bench|generated|confined|editor|cargo-test)/.test(d)) { chosen.add(d); } need(d); } };
if (only.length) for (const id of [...chosen]) need(id);
const todo = steps.filter(s => chosen.has(s.id));
for (const s of todo) if (s.last) s.after = [...(s.after ?? []), ...todo.filter(x => !x.last).map(x => x.id)];

const log = path.resolve(opt("--log", path.join(repo, ".out/ci"))); rmSync(log, { recursive: true, force: true }); mkdirSync(log, { recursive: true });
const env = { ...process.env, SOLID_NEXT: solid, CARGO_BUILD_JOBS: String(jobs), GITHUB_WORKSPACE: repo, TIMEFORMAT: "%R %U %S", ...lease?.env };
if (!cached) env.RX_NO_CACHE = "1";
// (Node's own cache of compiled code — what a module's text compiles to, by its content: no result of a suite)
env.NODE_COMPILE_CACHE ??= path.join(repo, ".out/node-code");
if (fast) Object.assign(env, { RX_PROFILE: profile, RX_WASM: path.join(target, "wasm32-unknown-unknown/checks/reactivescript.wasm"), RX_WORDS_WASM: path.join(target, "wasm32-unknown-unknown/checks/rx_words.wasm") });
const t0 = Date.now(), at = () => `${((Date.now() - t0) / 1000).toFixed(0).padStart(4)} s`;
const done = new Map(), running = new Map();
// what a step may grow to (RX_CI_MEM MB, 4000): a process of ours past it is stopped — ours: a descendant of this one
const LIMIT = (Number(process.env.RX_CI_MEM) || 4000) * 1024;
const watch = setInterval(() => {
  let ps; try { ps = execFileSync("ps", ["-Ao", "pid=,ppid=,rss=,comm="], { encoding: "utf8" }); } catch { return; }
  const p = new Map(ps.split("\n").map(l => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(l)).filter(Boolean).map(m => [Number(m[1]), { up: Number(m[2]), rss: Number(m[3]), c: m[4] }]));
  for (const [pid, x] of p) if (x.rss > LIMIT) { let q = x.up, k = 0; while (q > 1 && q !== process.pid && k++ < 60) q = p.get(q)?.up ?? 0; if (q === process.pid) { console.log(`${at()}  stopped ${pid} (${x.c}): ${Math.round(x.rss / 1024)} MB`); try { process.kill(pid, "SIGKILL"); } catch { /* ended */ } } }
}, 2000);
const stopAll = () => { for (const c of running.values()) if (c.child) try { process.kill(-c.child.pid, "SIGTERM"); } catch { /* ended */ } };
process.on("exit", stopAll); for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => process.exit(130));

/** A heavy step waits for the machine's lock first (its time is its own, not the wait's). The quick tier holds one lease
 *  for the whole run (below): its heavy steps share it, and none waits for another of the same run. */
async function start(s) {
  const n0 = Math.min(s.n ?? 1, jobs); running.set(s.id, { child: null, s, n: n0 });
  const release = s.heavy && !quick ? await heavy(`ci ${s.id}`, { want: n0, log: t => console.log(`${at()}  ${t}`) }) : () => {};
  const file = path.join(log, `${s.id}.log`), n = Math.min(n0, release.n ?? n0), cmd = s.run;
  const procs = fast && s.waits ? jobs : Math.max(1, n);   // (one that mostly waits runs as many processes as the run has; it counts `n`)
  const child = spawn("bash", ["-c", `exec >${JSON.stringify(file)} 2>&1; time { ${cmd}\n} 2>&1; code=$?; exit $code`], { cwd: path.join(repo, s.dir), env: { ...env, RX_JOBS: String(procs), BENCH_JOBS: String(procs), ...(done.get("crate")?.ok ? { RX_BUILT: "1" } : {}), ...release.env }, stdio: "ignore", detached: true });
  const began = Date.now(), wall = setTimeout(() => { try { process.kill(-child.pid, "SIGKILL"); } catch { /* ended */ } }, (s.limit ?? (Number(process.env.RX_CI_LIMIT) || 3600)) * 1000);
  running.set(s.id, { child, s, n });
  child.on("close", code => {
    clearTimeout(wall); release(); running.delete(s.id);
    const text = existsSync(file) ? readFileSync(file, "utf8") : "", m = /(\d+[.,]\d+) (\d+[.,]\d+) (\d+[.,]\d+)\s*$/.exec(text), cpu = m ? Number(m[2].replace(",", ".")) + Number(m[3].replace(",", ".")) : null;
    const used = /cache: .*? — --no-cache/.exec(text)?.[0]?.replace(" — --no-cache", "");
    done.set(s.id, { ok: code === 0, wall: (Date.now() - began) / 1000, cpu });
    console.log(`${at()}  ${code === 0 ? "ok  " : "FAIL"} ${s.id.padEnd(22)} ${((Date.now() - began) / 1000).toFixed(1).padStart(6)} s${cpu === null ? "" : `  ${cpu.toFixed(1).padStart(6)} s cpu`}${used ? `  ${used}` : ""}`);
    if (code !== 0) console.log(text.trim().split("\n").filter(l => !/^\d+[.,]\d+ \d+/.test(l)).slice(-12).map(l => `          ${l.slice(0, 200)}`).join("\n"));
    next();
  });
}
let ended; const finished = new Promise(r => { ended = r; });
function next() {
  for (let more = true; more;) {
    more = false;
    for (const s of todo) {
      if (done.has(s.id) || running.has(s.id)) continue;
      const why = s.not?.(); if (why) { done.set(s.id, { not: why }); more = true; continue; }
      const needs = (s.after ?? []).filter(d => chosen.has(d)), lost = needs.find(d => done.get(d)?.ok === false && /^(npm|crate$|wasm|node-build|runtime$|bench-install)/.test(d));
      if (lost && !s.last) { done.set(s.id, { ok: false, not: `${lost} failed` }); console.log(`${at()}  FAIL ${s.id}: not run, ${lost} failed`); more = true; continue; }
      if (!needs.every(d => done.has(d))) continue;
      const busy = [...running.values()].flatMap(r => r.s.uses ?? []), uses = s.uses ?? [];
      if (uses.some(u => (u !== "binding-read" && busy.includes(u)) || (u === "binding" && busy.includes("binding-read")) || (u === "binding-read" && busy.includes("binding")))) continue;
      const load = [...running.values()].reduce((a, r) => a + r.n, 0), n = Math.min(s.n ?? 1, jobs);
      if (load && load + n > jobs && !(quick && s.eager && load <= jobs / 2)) continue;
      start(s); more = true;
    }
  }
  if (!running.size) { if (todo.some(s => !done.has(s.id))) { console.log(`steps that wait for each other: ${todo.filter(s => !done.has(s.id)).map(s => s.id).join(", ")}`); process.exit(3); } ended(); }
}
console.log(`${quick ? "quick" : "everything"}: ${todo.length} steps, ${jobs} at once${cached ? ", results kept" : ", nothing kept from before"} — logs in ${path.relative(process.cwd(), log) || log}`);
next(); await finished; clearInterval(watch);
const rows = todo.map(s => ({ id: s.id, ...done.get(s.id) })), failed = rows.filter(r => r.ok === false), not = rows.filter(r => r.not && r.ok !== false);
const cpu = rows.reduce((a, r) => a + (r.cpu ?? 0), 0), wall = (Date.now() - t0) / 1000;
writeFileSync(path.join(log, "summary.json"), JSON.stringify({ quick, cached, jobs, wall, cpu, steps: rows }, null, 1));
for (const r of not) console.log(`not run: ${r.id}: ${r.not}`);
console.log(`\n${rows.filter(r => r.ok).length} passed, ${failed.length} failed${failed.length ? ` (${failed.map(r => r.id).join(", ")})` : ""}${not.length ? `, ${not.length} not run here` : ""} — ${wall.toFixed(0)} s, ${cpu.toFixed(0)} s of CPU; longest: ${rows.filter(r => r.wall).sort((a, b) => b.wall - a.wall).slice(0, 5).map(r => `${r.id} ${r.wall.toFixed(0)}`).join(", ")}`);
process.exit(failed.length ? 1 : 0);
