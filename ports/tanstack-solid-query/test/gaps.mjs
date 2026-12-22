// Minimal repros of the language-level gaps met while porting (README, "Language
// gaps"). Each case is compiled with this checkout's compiler; the expected
// codes are today's behaviour, gap included, so a change shows up here.
// Usage: node test/gaps.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { app } from "../../../compiler/index.js";

const dir = join(dirname(fileURLToPath(import.meta.url)), "gaps");
const codes = file => {
  const result = JSON.parse(app(join(dir, file), "dom"));
  return { result, codes: result.modules ? [] : [...new Set((result.diagnostics ?? [result.error]).map(d => d.code))] };
};

const cases = [
  ["new-expression.rx", ["JS_NEW"], "G1 no `new`: a consumer cannot construct QueryClient"],
  ["words-in-rx.rx", [], "G2 (fixed) words in an .rx signature: accepted (rx-tsc too, below)"],
  ["key-native.rx", ["KEY_MISSES_INPUT"], "G3 (fixed) key misses input, through the native port: reported"],
  ["key-native-ok.rx", [], "G3 positive control: the key reads the input"],
  ["key-js.rx", ["KEY_MISSES_INPUT"], "G3 control, JS row with key/keyed: reported"],
  ["handler-native.rx", [], "G4 (fixed) writing onSuccess, native port: accepted (handler proven by the body)"],
  ["handler-js.rx", [], "G4 control, JS row with handler: accepted"],
  ["native-use.rx", ["KEY_MISSES_INPUT"], "G3/G4 second use case through a barrel: key enforced, handler accepted"],
  ["native-use-ok.rx", [], "G3/G4 second use case, positive control"],
  ["native-lie.rx", ["HANDLER_NOT_PROVEN", "REACTIVE_WRITE_IN_OWNED_SCOPE", "ACTION_CALLED_IN_OWNED_SCOPE"], "G4 malicious: an unproven handler admits no write to importers"],
  ["native-host-lie.rx", ["HANDLER_NOT_PROVEN", "REACTIVE_WRITE_IN_OWNED_SCOPE", "ACTION_CALLED_IN_OWNED_SCOPE"], "G4 malicious: handler forwarded to a tracked host position: refused"],
  ["throw-on-error-write.rx", ["REACTIVE_WRITE_IN_OWNED_SCOPE", "ACTION_CALLED_IN_OWNED_SCOPE"], "G4 host control: throwOnError runs in the host's computation, a writing closure is refused"],
  ["nested-word.rx", ["CONTRACT_WORD_UNREAD"], "MO-10m: a word in a nested record is refused, not stripped"],
  ["tracked-direct.rx", ["ASYNC_CALLBACK"], "G5 control: promise closure for `tracked (...) => any` (the host promises nothing about a promise): refused"],
  ["tracked-union.rx", [], "G5 (fixed) promise closure for `tracked (...) => unknown | Promise<unknown>`: accepted"],
  ["lost-update.rx", ["LOST_UPDATE"], "G6 (fixed) `id := id + 1` held by a query: reported"],
  ["lost-update-ok.rx", [], "G6 positive control: `id := v => v + 1`"],
  ["action-rethrow.rx", ["UNCAUGHT_ACTION_FAILURE"], "G7 control: an action that declares nothing still may not let a failure out"],
  ["action-rejects.rx", [], "G7 fixed: an action declaring rejects(Error) hands the failure to its awaiting caller"],
  ["action-dropped.rx", ["REJECTION_DROPPED"], "G7 negative: a handler that drops a rejecting action's promise"],
  ["per-row.rx", ["INSTANTIATION_NOT_BOUND"], "G8 control: a factory in a map callback stays refused"],
  ["row-list.rx", [], "G8 fixed: a row list instantiates per element (RG-2d)"],
  ["row-list-held.rx", ["RESULT_AS_VALUE"], "G8 open: a row list of results whose fields hold"],
  ["optional-ref.rx", [], "G9 (fixed) optional ref: compiles"],
];
for (const [file, expected, label] of cases) {
  const { result, codes: actual } = codes(file);
  assert.deepEqual(actual, expected, `${file}: ${JSON.stringify(result.diagnostics ?? result.error)}`);
  console.log(`✓ ${label} (${expected.join(", ") || "compiles"})`);
}

// G2 (fixed): the TypeScript projection leaves the words out (rx-tsc, as the library build).
const tsc = spawnSync(process.execPath, [resolve(dir, "../../../../tooling/rx-language-server/bin/tsc.js")], { cwd: dir, encoding: "utf8" });
assert.equal(tsc.status, 0, tsc.stdout + tsc.stderr);
assert.doesNotMatch(tsc.stdout, /TS1005/);
console.log("✓ G2 (fixed) rx-tsc accepts the words (no TS1005)");

// G9 (fixed 2026-12-13): a JS caller of the module factory ABI passes a `ref` argument as a getter or a value
// (E-9b, as Solid libraries' MaybeGetter), or leaves an optional one out; the factory reads it through `__rt.refArg`.
const pick = JSON.parse(app(join(dir, "optional-ref.rx"), "ssr", null, false, true)).modules[join(dir, "optional-ref.rx")].code;
assert.match(pick, /function v\$pick\(v\$options\) \{\s*v\$options = __rt\.refArg\(v\$options\);/);
mkdirSync(join(dir, "../../.work"), { recursive: true });
const g9 = join(dir, "../../.work/g9-optional-ref.mjs");
writeFileSync(g9, pick);
const { createApp } = await import("@reactivescript/runtime");
const { createRoot } = await import("solid-js");
const api = (await import(pathToFileURL(g9).href)).default(createApp({ root: null }));
const [omitted, getter, value] = createRoot(dispose => { const r = [api.pick()(), api.pick(() => ({ n: 4 }))(), api.pick({ n: 5 })()]; dispose(); return r; });
assert.deepEqual([omitted, getter, value], [0, 4, 5]);
console.log("✓ G9 (fixed) a JS caller of the module factory: pick() = 0, pick(() => ({ n: 4 })) = 4, pick({ n: 5 }) = 5");
