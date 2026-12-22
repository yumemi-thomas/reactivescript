// G9: the generated module factory ABI declaration (dist/*.d.ts default export, compiler/build-lib.mjs) as an
// installed TypeScript app sees it. test/abi-consumer.ts is type-checked strictly (no diagnostics: positives check,
// every @ts-expect-error is an error), then run under Node against the server build (types resolve with
// the `node` condition, as it runs).
// Usage: node test/abi.mjs   (after the package is built)
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { checkConsumer } from "../../../ref/type-program.mjs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const file = join(here, "abi-consumer.ts");
checkConsumer([file], { strict: true, lib: ["es2022", "dom"], customConditions: ["node"],
  jsx: "preserve", jsxImportSource: "@solidjs/web", allowImportingTsExtensions: true });
console.log("✓ abi consumer: tsrs --strict, 0 diagnostics (positives and @ts-expect-error negatives)");
const run = spawnSync(process.execPath, [file], { cwd: here, encoding: "utf8" });
assert.equal(run.status, 0, run.stderr + run.stdout);
process.stdout.write(run.stdout);

// The upstream tests cover a missing provider. Exercise the successful adapter path too.
const { createRoot, createComponent } = await import("solid-js");
const { QueryClient, QueryClientProvider, useQueryClient, useIsRestoring } = await import("./adapter.mjs");
createRoot(dispose => {
  try {
    const client = new QueryClient();
    assert.equal(useQueryClient(client), client);
    assert.equal(useIsRestoring()(), false);
    let observed;
    const read = createComponent(QueryClientProvider, {
      client,
      get children() { observed = useQueryClient(); return null; },
    });
    read(); // Solid server components return a lazy reader.
    assert.equal(observed, client);
  } finally {
    dispose();
  }
});
console.log("✓ JS adapter returns the explicit and provided client by identity");
