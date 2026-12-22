// Check the adapter even when an upstream project skips declarations.
import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { readFileSync } from "node:fs";
import { API, formatDiagnostics } from "tsrs/sync";
import { createFileSystemLayer } from "tsrs/fs";

export function checkAdapter(here, cwd) {
  cwd = resolve(cwd);
  const api = new API({ cwd });
  try {
    const configFileName = join(cwd, "tsconfig.types.json");
    const { config, error } = api.readConfigFile(configFileName);
    assert(!error, error?.text);
    const { options, errors } = api.parseJsonConfigFileContent(config, { configFileName });
    assert.equal(errors.length, 0, formatDiagnostics(errors, api));
    const adapter = resolve(here, "test/adapter.d.mts");
    const source = readFileSync(adapter, "utf8");
    const marked = source + "\ntype __AdapterNegativeControl = Assert<false>;\n";
    const snapshot = api.createSnapshot({
      fileSystem: createFileSystemLayer([[adapter, marked]]),
      createPrograms: [{ rootFiles: [adapter], compilerOptions: { ...options, skipLibCheck: false, noEmit: true } }],
    });
    const program = snapshot.operation.createdPrograms[0];
    assert(program.getSourceFile(adapter), "adapter missing from typecheck");
    const ds = [...program.getSyntacticDiagnostics(adapter), ...program.getSemanticDiagnostics(adapter)];
    assert(ds.length === 1 && ds[0].code === 2344 && ds[0].startPosition.line === source.split(/\r\n?|\n/).length,
      "Expected only the adapter negative control to fail\n" + formatDiagnostics(ds, program));
    console.log("✓ adapter declarations checked, negative control rejected");
  } finally { api.close(); }
}
