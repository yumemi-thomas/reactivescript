// Trial only. Run at the repository root with the file from ref's crate --requests.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { parseProgram } from "../../../../ref/src/parse.ts";

const corpus = new Map();
for (const p of JSON.parse(readFileSync(process.argv[2], "utf8"))) {
  for (const [file, text] of Object.entries(p.files)) {
    if (/(?<!\.d)\.rx$/.test(file)) corpus.set(text, p.id + " " + file);
  }
}
for (const file of execFileSync("rg", ["--files", "examples", "bench/misuse/apps", "ports",
  "-g", "*.rx", "-g", "!*.d.rx", "-g", "!**/node_modules/**"], { encoding: "utf8" }).trim().split("\n")) {
  corpus.set(readFileSync(file, "utf8"), file);
}

function each(x, fn) {
  if (x && typeof x === "object" && fn(x) !== false) for (const y of Object.values(x)) each(y, fn);
}
// Source order only. An await operand is read before suspension. A closure
// has its own execution time. This trial deliberately avoids path inference.
function scan(program, hit) {
  let waits = 0;
  each(program, component => {
    if (component.k !== "component") return;
    each([component.decls, component.view], arrow => {
      if (arrow.k === "component") return false;
      const body = arrow.k === "action" ? arrow.body : arrow.k === "fn" ? arrow.stmts : null;
      if (!body) return;
      const before = new Set(), after = new Set();
      let waited = false;
      const read = (node, set) => {
        if (node.k === "member" && node.o.k === "id" && node.o.name === component.props) set.add(node.p);
      };
      each(body, node => {
        if (node.k === "fn" || node.k === "action") return false;
        if (node.k === "await") {
          each(node.e, expr => read(expr, waited ? after : before));
          waited = true;
          return false;
        }
        read(node, waited ? after : before);
      });
      if (waited) waits++;
      for (const field of before) if (after.has(field)) hit(component.name, field, body);
    });
  });
  return waits;
}
for (const [after, expected] of [["props.id", 1], ["id", 0]]) {
  const control = parseProgram(`component Editor(props: { id: number }) {
    action save() { let id = props.id; await send(props.id); done(${after}) }
    <button onClick={save}>go</button>
  }`);
  let hits = 0;
  assert.equal(scan(control, () => hits++), 1);
  assert.equal(hits, expected);
}
let parsed = 0, waits = 0;
const hits = new Map();
for (const [text, source] of corpus) {
  let program;
  try { program = parseProgram(text); } catch { continue; }
  parsed++;
  waits += scan(program, (name, field, body) => hits.set(JSON.stringify([body, field]), { source, name, field }));
}
console.log(JSON.stringify({ unique: corpus.size, parsed, waits, hits: [...hits.values()] }, null, 2));
