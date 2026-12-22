#!/usr/bin/env node
// Read-only. Follow the compiler's resolved import graph, including re-exports.
const fs = require("node:fs");
const path = require("node:path");
const { checkProgram } = require("../src/rxc.js");
const { auditRows, hostTrust } = require("../src/strict.js");

const args = process.argv.slice(2);
const files = args.filter(a => a !== "--json" && a !== "--strict" && a !== "--static");
if (!files.length || files.some(f => f.startsWith("-") || !f.endsWith(".rx"))) {
  console.error("usage: rx-audit [--json] [--strict] [--static] <entry.rx|file.d.rx>...");
  process.exit(2);
}
try {
  const seen = new Map();
  const include = (file, importer) => {
    if (!seen.has(file)) seen.set(file, []);
    if (importer) seen.get(file).push(importer);
  };
  const errors = [], packageTrust = new Set(), decisions = new Map();
  for (const name of files) {
    const file = path.resolve(name);
    if (!fs.statSync(file).isFile()) throw new Error(name + " is not a file");
    if (file.endsWith(".d.rx")) include(file);
    else {
      const result = checkProgram(file);
      if (result.error) throw new Error(result.error);
      for (const d of result.diagnostics) if (d.severity !== "warning") errors.push(d);
      for (const row of hostTrust(file, result)) decisions.set(JSON.stringify(row), row);
      for (const js of result.packageTrust ?? []) packageTrust.add(js);
      for (const use of result.declarations ?? []) include(path.resolve(use.file), use.importer);
    }
  }
  const rows = [...decisions.values()].concat([...seen.keys()].sort().flatMap(file => auditRows(file, seen.get(file), args.includes("--static"))));
  const unchecked = rows.filter(r => r.trusted || r.reason).length;
  if (args.includes("--json")) console.log(JSON.stringify({ rows, unchecked, errors, packageTrust: [...packageTrust].sort() }, null, 2));
  else {
    const explained = new Set();
    for (const r of rows) {
      if (r.generated && !explained.has(r.file)) {
        explained.add(r.file);
        const spec = r.file.split(path.sep).join("/").split("/node_modules/.rx-types/").at(1)?.replace(/\.d\.rx$/, "");
        const where = spec ? `rx-types/${spec}.d.rx (start with rx-declare ${spec})` : path.relative(process.cwd(), r.file) + " after removing the //@ generated line";
        console.log(`Generated draft. Review the rows in ${where}, then verify them. A draft alone establishes no trust.`);
      }
      const tags = [r.code ?? (r.reason && !r.trusted ? "UNVERIFIED_ROW" : undefined), r.status, r.static?.risk, r.trusted && "trusted", r.generated && "generated", r.overlay && "overlay"].filter(Boolean);
      console.log(`${path.relative(process.cwd(), r.file)}:${r.line} ${r.name} [${tags.join(", ")}]${r.reason && !r.generated ? " " + r.reason : ""}`);
      if (r.declaration) console.log("  " + r.declaration);
    }
    for (const js of [...packageTrust].sort()) console.log("[native package JS trust] " + js);
    for (const d of errors) console.error(d.code, d.message);
    console.log(`${rows.length} runtime rows, ${unchecked} explicitly trusted or lacking current evidence`);
  }
  if (errors.length || (args.includes("--static") && rows.some(r => r.status === "mismatch")) || (args.includes("--strict") && rows.some(r => r.reason || (r.trusted && !r.package)))) process.exitCode = 1;
} catch (err) {
  console.error("rx-audit: " + err.message);
  process.exitCode = 2;
}
