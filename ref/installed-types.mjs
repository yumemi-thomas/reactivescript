// The installed packages provide a changing corpus of real type annotations. Only
// collect standalone types. A predicate such as "x is T" requires its return context.
import { API } from "tsrs/sync";
import * as ts from "tsrs/ast/is";
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname, basename } from "node:path";

const types = new Map();
const api = new API({ cwd: import.meta.dirname });
try {
  const program = api.createSnapshot({ createPrograms: [{ rootFiles: [join(import.meta.dirname, "src/check.ts")], compilerOptions: { types: [] } }] }).operation.createdPrograms[0];
  const lib = program.getSourceFileNames().find(f => basename(f) === "lib.es5.d.ts");
  if (!lib) throw Error("Cannot locate the tsrs standard library");
  for (const root of ["tsrs/lib", "@types/node", "undici-types"]) {
    const dir = root === "tsrs/lib" ? dirname(lib) : join(import.meta.dirname, "node_modules", root);
    for (const file of readdirSync(dir, { recursive: true }).sort()) {
      if (!file.endsWith(".d.ts")) continue;
      const path = join(dir, file);
      const lease = api.createSourceFile(path, readFileSync(path, "utf8"));
      const src = lease.sourceFile;
      function visit(node) {
        const type = node.type;
        if (type && ts.isTypeNode(type) && !ts.isTypePredicateNode(type)) {
          const text = type.getText(src);
          if (!types.has(text)) types.set(text, root + "/" + file + ":" + (1 + src.getLineAndCharacterOfPosition(type.getStart(src)).line));
        }
        node.forEachChild(visit);
      }
      try { visit(src); } finally { lease.dispose(); }
    }
  }
} finally { api.close(); }
process.stdout.write(JSON.stringify([...types]));
