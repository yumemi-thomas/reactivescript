#!/usr/bin/env node
// Read-only. Follow the compiler's resolved import graph, including re-exports.
const fs = require("node:fs");
const path = require("node:path");
const { checkProgram } = require("../src/rxc.js");
const { auditRows } = require("../src/strict.js");

const args = process.argv.slice(2);
const files = args.filter(a => a !== "--json" && a !== "--strict");
if (!files.length || files.some(f => f.startsWith("-") || !f.endsWith(".rx"))) {
  console.error("usage: rx-audit [--json] [--strict] <entry.rx|file.d.rx>...");
  process.exit(2);
}
try {
  const seen = new Map();
  const include = (file, importer) => {
    if (!seen.has(file)) seen.set(file, []);
    if (importer) seen.get(file).push(importer);
  };
  const errors = [];
  for (const name of files) {
    const file = path.resolve(name);
    if (!fs.statSync(file).isFile()) throw new Error(name + " is not a file");
    if (file.endsWith(".d.rx")) include(file);
    else {
      const result = checkProgram(file);
      if (result.error) throw new Error(result.error);
      for (const d of result.diagnostics) if (d.severity !== "warning") errors.push(d);
      for (const use of result.declarations) include(path.resolve(use.file), use.importer);
    }
  }
  const rows = [...seen.keys()].sort().flatMap(file => auditRows(file, seen.get(file)));
  const unchecked = rows.filter(r => r.trusted || r.reason).length;
  if (args.includes("--json")) console.log(JSON.stringify({ rows, unchecked, errors }, null, 2));
  else {
    for (const r of rows) {
      const tags = [r.status, r.trusted && "trusted", r.generated && "generated", r.overlay && "overlay"].filter(Boolean);
      console.log(`${path.relative(process.cwd(), r.file)}:${r.line} ${r.name} [${tags.join(", ")}]${r.reason ? " " + r.reason : ""}`);
    }
    for (const d of errors) console.error(d.code, d.message);
    console.log(`${rows.length} runtime rows, ${unchecked} explicitly trusted or lacking current evidence`);
  }
  if (errors.length || (args.includes("--strict") && unchecked)) process.exitCode = 1;
} catch (err) {
  console.error("rx-audit: " + err.message);
  process.exitCode = 2;
}
