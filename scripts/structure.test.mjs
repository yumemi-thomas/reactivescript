// scripts/structure.mjs's positive controls: each defect it is there to refuse, planted in memory on the tree as it is,
// must be refused with the defect named; the tree as it is must pass. node scripts/structure.test.mjs
import assert from "node:assert/strict";
import { judge, loadRecord, margin, measure, read, tighten } from "./structure.mjs";

const record = loadRecord(), base = read();
const run = (edit, rec = record) => { const files = new Map(base); edit?.(files); return judge(measure(files), rec); };
const prepend = (files, f, line) => files.set(f, `${line}\n${files.get(f)}`);
let n = 0;
const fails = (name, failures, pattern) => {
  assert.ok(failures.some(f => pattern.test(f)), `${name}: expected a failure matching ${pattern}, got ${JSON.stringify(failures)}`);
  n++;
};

assert.deepEqual(run(), [], "the tree as it is passes");

// an upward edge: names (rank 1) uses emit (rank 12)
fails("upward", run(f => prepend(f, "names.rs", "use crate::emit::Target;")), /^names -> emit \(1 uses\): goes up, rank 1 uses rank 12/);
// a sideways edge, grouped: emit and project are one rank
fails("sideways", run(f => prepend(f, "emit.rs", "use crate::{project::PRELUDE, ast::Decl};")), /^emit -> project \(1 uses\): goes sideways/);
// an allowed edge used once more
const allowed = record.allowed["infer -> check"].uses;
fails("more uses", run(f => prepend(f, "infer.rs", "use crate::check::show;")), new RegExp(`^infer -> check: ${allowed + 1} uses, more than the ${allowed} allowed`));
// an allowed edge removed from the code and left in the record
fails("edge gone", run(f => f.set("app.rs", f.get("app.rs").replaceAll("serve::", "elsewhere::"))), /^app -> serve: allowed, and no longer used/);
// a file past its record and the margin
// (counted from the file as it is, which may stand anywhere within its margin: planted from the record alone, the test
// failed whenever project.rs was not at its record exactly)
const big = record.sizes["project.rs"], now = measure(base).sizes.get("project.rs"), room = big + margin(big) - now;
fails("oversized", run(f => f.set("project.rs", f.get("project.rs") + "\n".repeat(room + 1))), new RegExp(`^project\\.rs: ${big + margin(big) + 1} lines, past its record ${big}`));
// …and at the margin exactly, it passes
assert.deepEqual(run(f => f.set("project.rs", f.get("project.rs") + "\n".repeat(room))), [], "a file at its record plus the margin passes");
// a file shrunk by more than the margin keeps no room
fails("shrunk", run(f => f.set("names.rs", "")), /^names\.rs: 0 lines, 202 fewer than its record/);
// a new module, in no layer and with no size
const added = run(f => f.set("big.rs", "fn a() {}\n"));
fails("new module", added, /^big: in no layer/);
fails("new file", added, /^big\.rs: 1 lines, no recorded size/);
// a comment that names another module is not a use
assert.deepEqual(run(f => prepend(f, "names.rs", "// see crate::check::Node")), [], "a comment is not a use");
// --tighten lowers and never raises
const t = tighten(measure(new Map([...base].map(([k, v]) => [k, k === "project.rs" ? v + "\n".repeat(500) : v]))), record);
assert.equal(t.sizes["project.rs"], big, "tighten never raises a size");
assert.deepEqual(tighten(measure(base), { ...record, allowed: { ...record.allowed, "names -> ast": { uses: 1, what: "not upward" } } }).allowed, record.allowed, "tighten drops an edge that is not upward");

console.log(`structure: ${n} planted defects refused, the tree as it is passes`);
