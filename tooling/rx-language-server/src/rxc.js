// The crate's side of the server: `rxc serve`'s requests (spec/11 CP-8e). The mapper asks for a file's virtual code
// synchronously, so the requests are synchronous calls: into the crate's WebAssembly build, loaded in process (one build
// for every platform), or, when $RXC names a binary, a short `rxc serve` run per request or batch.
const { runCompiler } = require("./rxc-process.js");
const { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync, readFileSync, statSync, realpathSync } = require("node:fs");
const path = require("node:path");
const { tmpdir } = require("node:os");

const repo = path.resolve(__dirname, "../../..");

/** The `rxc` binary, when $RXC names one. */
function rxcPath() {
  return process.env.RXC || path.join(repo, "compiler/target/release/rxc");
}

/** The WebAssembly build: $RX_WASM, else the one bundled beside this file (the packaged extension), else the
 *  repository's (`cargo build --lib --release --target wasm32-unknown-unknown`). */
function wasmPath() {
  if (process.env.RX_WASM) return process.env.RX_WASM;
  for (const f of [path.join(__dirname, "rxc.wasm"), path.join(repo, "compiler/target/wasm32-unknown-unknown/release/reactivescript.wasm")]) if (existsSync(f)) return f;
  return undefined;
}

/** CN-3d: whether `file` is in a client-only app, which the Vite front end checks as one (nothing server-rendered is on
 *  screen while a first load waits). The nearest package.json says so itself (`"reactivescript": { "client": true }`, or
 *  false), or it is a Vite app with a page of its own (`index.html`) whose config never mentions SSR. */
function clientOnly(file) {
  for (let dir = path.dirname(path.resolve(file)); path.basename(dir) !== "node_modules"; dir = path.dirname(dir)) {
    const manifest = path.join(dir, "package.json");
    if (existsSync(manifest)) {
      let said;
      try { said = JSON.parse(readFileSync(manifest, "utf8")).reactivescript?.client; } catch { return false; }
      if (typeof said === "boolean") return said;
      if (!existsSync(path.join(dir, "index.html"))) return false;
      const config = ["ts", "mts", "cts", "js", "mjs", "cjs"].map(x => path.join(dir, "vite.config." + x)).find(f => existsSync(f));
      return !!config && !/ssr|hydratable|universal/i.test(readFileSync(config, "utf8"));
    }
    if (path.dirname(dir) === dir) return false;
  }
  return false;
}

/** The crate in process, over `src/wasm.rs`'s ABI. */
function loadWasm(file) {
  let x;
  const enc = new TextEncoder(), dec = new TextDecoder();
  const put = bytes => {
    const p = x.rx_alloc(bytes.length + 4);
    const m = new Uint8Array(x.memory.buffer);
    new DataView(x.memory.buffer).setUint32(p, bytes.length, true);
    m.set(bytes, p + 4);
    return p;
  };
  const env = {
    rx_read(ptr, len) {
      const f = dec.decode(new Uint8Array(x.memory.buffer, ptr, len));
      if (f.startsWith("\0realpath:")) {
        try { return put(enc.encode(realpathSync(f.slice(10)).replaceAll("\\", "/"))); } catch { return 0; }
      }
      try { if (!statSync(f).isFile()) return 0; return put(readFileSync(f)); } catch { return 0; }
    },
  };
  x = new WebAssembly.Instance(new WebAssembly.Module(readFileSync(file)), { env }).exports;
  return (method, params) => {
    const req = enc.encode(JSON.stringify({ method, params }));
    const p = x.rx_alloc(req.length);
    new Uint8Array(x.memory.buffer).set(req, p);
    const out = x.rx_call(p, req.length);
    const n = new DataView(x.memory.buffer).getUint32(out, true);
    const text = dec.decode(new Uint8Array(x.memory.buffer, out + 4, n));
    x.rx_free(out, n + 4);
    return JSON.parse(text);
  };
}

function viaProcess(method, requests) {
  const input = requests.map((params, i) => JSON.stringify({ id: i + 1, method, params })).join("\n") + "\n";
  const output = runCompiler(rxcPath(), ["serve"], { input, timeout: 60_000 });
  const lines = output.split("\n").filter(Boolean);
  if (lines.length !== requests.length) throw new Error(`rxc serve: expected ${requests.length} answers, got ${lines.length}`);
  return lines.map((line, i) => {
    const { id, result } = JSON.parse(line);
    if (id !== i + 1) throw new Error(`rxc serve: unexpected reply ${id} to request ${i + 1}`);
    return result;
  });
}

let wasm;
function ask(method, params) {
  return askAll(method, [params])[0];
}
function askAll(method, requests) {
  if (!requests.length) return [];
  if (process.env.RXC || !wasmPath()) return viaProcess(method, requests);
  try {
    const request = wasm ??= loadWasm(wasmPath());
    return requests.map(params => request(method, params));
  } catch (e) {
    wasm = undefined; // a trap (a panic in the crate) leaves the instance unusable: the next request makes a new one
    throw e;
  }
}

/** A file's projection (`code`, `mappings`, `ranges`, UTF-16 offsets) and its diagnostics, as the editor has it. */
function analyze(file, text, prelude, overlays = {}, incremental = true) {
  return ask("analyze", { file, overlays: { ...overlays, [file]: text }, prelude, incremental, editor: true, spa: clientOnly(file) });
}

/** E-5a: the crate's diagnostics for every module `entry` loads, checked as a build checks them: `whole`, the loaded
 *  modules as the whole program, with `hosts` the modules a JS host imports with ?rx-lib; `spa`, a client-only build. */
function checkProgram(entry, { whole = false, hosts = [], spa = clientOnly(entry) } = {}) {
  return ask("analyze", { file: entry, overlays: {}, prelude: undefined, whole, hosts, spa, all: true });
}

/** Where a file's projection imports the prelude from: written once beside the nearest `node_modules`, so its own
 *  `@solidjs/web` resolves; a `.d.ts`, so the import needs no extension. */
const preludes = new Set();
let scratch;
function temporaryPrelude() {
  if (!scratch) {
    scratch = mkdtempSync(path.join(tmpdir(), "rx-prelude-"));
    process.once("exit", () => rmSync(scratch, { recursive: true, force: true }));
  }
  return path.join(scratch, "prelude");
}
function preludeFor(file) {
  let dir = path.dirname(file);
  while (path.dirname(dir) !== dir && !existsSync(path.join(dir, "node_modules"))) dir = path.dirname(dir);
  // Standalone files have no project directory. Never create /node_modules.
  let at = path.dirname(dir) === dir ? temporaryPrelude() : path.join(dir, "node_modules", ".reactivescript", "prelude");
  if (preludes.has(at)) return at;
  const text = ask("prelude", {});
  try {
    mkdirSync(path.dirname(at), { recursive: true });
    const f = at + ".d.ts";
    if (!existsSync(f) || readFileSync(f, "utf8") !== text) writeFileSync(f, text);
  } catch (error) {
    if (!["EACCES", "EROFS", "EPERM", "ENOTDIR", "EEXIST"].includes(error.code)) throw error;
    at = temporaryPrelude();
    if (!preludes.has(at)) writeFileSync(at + ".d.ts", text);
  }
  preludes.add(at);
  return at;
}

/** TY-6: the boundary check for a `.d.rx` against the JS module it declares (`module`, as an import from beside it). */
function boundary(file, module) {
  return ask("boundary", { file, module });
}

/** TY-4b: the `.d.ts` a `.d.rx` stands for, for a JS module with no TypeScript types of its own. */
function declaration(file) {
  return ask("declaration", { file });
}

function draftChecks(texts) {
  return askAll("declaration", texts.map(text => ({ text })));
}

/** MO-8k: the resolved declaration or null. For drafting, distinguish
 *  unavailable native exports from JS imports without declarations. */
function lookup(file, spec, forDraft = false) {
  return ask("lookup", { file, spec, forDraft });
}
/** Resolve the graph's package imports before publishing any drafts. */
function draftLookups(sites) {
  return askAll("lookup", sites.map(({ from, spec }) => ({ file: from, spec, forDraft: true })));
}
/** MO-8j, TY-7: a declaration file's rows as the parser reads them: `{ rows: [{ name, kind, line, end, trusted }] }`. */
function rows(file) {
  return ask("rows", { file });
}
module.exports = { analyze, clientOnly, checkProgram, preludeFor, boundary, declaration, lookup, draftLookups, draftChecks, rows, rxcPath, wasmPath };
