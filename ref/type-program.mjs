// Scope remote symbols and types to the API session that owns them.
import { API, SymbolFlags, formatDiagnostics } from "tsrs/sync";
import { resolve } from "node:path";
import assert from "node:assert/strict";
export { formatDiagnostics };

export function withProgram(files, options, inspect) {
  const api = new API({ cwd: process.cwd() });
  try {
    const rootFiles = files.map(f => resolve(f));
    const config = api.parseJsonConfigFileContent({ files: rootFiles, compilerOptions: {
      target: "es2022", module: "esnext", moduleResolution: "bundler", noEmit: true,
      types: [], skipLibCheck: true, ...options,
    } }, { configDirectory: process.cwd() });
    assert.equal(config.errors.length, 0, formatDiagnostics(config.errors, api));
    const snapshot = api.createSnapshot({ createPrograms: [{ rootFiles, compilerOptions: config.options }] });
    const program = snapshot.operation.createdPrograms[0];
    return inspect(program, snapshot.getProject(program.id).checker);
  } finally { api.close(); }
}

export function diagnostics(program) {
  return [...program.getConfigFileParsingDiagnostics(), ...program.getProgramDiagnostics(),
    ...program.getGlobalDiagnostics(), ...program.getSyntacticDiagnostics(), ...program.getSemanticDiagnostics()];
}

export function checkConsumer(files, options) {
  withProgram(files, options, program => {
    const errors = diagnostics(program);
    assert.equal(errors.length, 0, formatDiagnostics(errors, program));
  });
}

export function exportKinds(file, customConditions = []) {
  return withProgram([file], { jsx: "preserve", jsxImportSource: "@solidjs/web", allowImportingTsExtensions: true,
    customConditions }, (program, checker) => {
    const mod = checker.getSymbolAtLocation(program.getSourceFile(resolve(file)));
    return new Map(checker.getExportsOfModule(mod).map(symbol => {
      const target = symbol.flags & SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol;
      const value = target.flags & SymbolFlags.Value, type = target.flags & SymbolFlags.Type;
      return [symbol.name, value ? (type ? "value+type" : "value") : "type"];
    }));
  });
}
