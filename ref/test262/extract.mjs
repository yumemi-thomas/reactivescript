// Regenerates ref/test262/corpus/ and ref/test262/cases.json from a checkout of tc39/test262 at the commit in
// ref/test262/TEST262: the expression-level tests only (literals, operators, optional chaining, spread, arrow
// functions; no statement, class, function, generator or scoping test), each expression the value of an equation.
//   node ref/test262/extract.mjs /path/to/test262        (read-only: the checkout is never written)
// Deterministic: the same checkout writes the same files. See ref/test262/README.md for what each outcome means.
import { readFileSync, readdirSync, writeFileSync, mkdirSync, rmSync, existsSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, relative, basename } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { parseAst } from "rolldown/parseAst";

const here = fileURLToPath(new URL(".", import.meta.url));
const root = process.argv[2] ?? process.env.TEST262;
if (!root || !existsSync(join(root, "test/language"))) { console.error("usage: node ref/test262/extract.mjs <test262 checkout>"); process.exit(2); }
const pin = readFileSync(join(here, "TEST262"), "utf8").trim();
const head = execFileSync("git", ["-C", root, "rev-parse", "HEAD"]).toString().trim();
if (head !== pin) { console.error(`extract: the checkout is at ${head}, ref/test262/TEST262 pins ${pin}`); process.exit(2); }

// Where the cases come from, and at most how many cases each directory gives (a directory of thousands of tests about
// one form — regexp's pattern grammar, object methods, assignment targets — is sampled, in file order).
const DIRS = [
  ["literals/string", 160], ["literals/numeric", 90], ["literals/bigint", 30], ["literals/boolean", 10], ["literals/null", 10], ["literals/regexp", 25],
  ["expressions/template-literal", 60], ["expressions/tagged-template", 20],
  ...["addition", "subtraction", "multiplication", "division", "modulus", "exponentiation", "unary-minus", "unary-plus", "bitwise-and", "bitwise-or", "bitwise-xor", "bitwise-not", "left-shift", "right-shift", "unsigned-right-shift",
    "logical-and", "logical-or", "logical-not", "coalesce", "conditional", "comma", "concatenation", "grouping", "typeof", "void", "in", "instanceof",
    "equals", "does-not-equals", "strict-equals", "strict-does-not-equals", "less-than", "less-than-or-equal", "greater-than", "greater-than-or-equal"].map(d => [`expressions/${d}`, 12]),
  ["expressions/optional-chaining", 40], ["expressions/array", 30], ["expressions/object", 30], ["expressions/call", 30], ["expressions/property-accessors", 20], ["expressions/arrow-function", 40],
  // what .rx removes (07 §3): each must be refused
  ["expressions/assignment", 15], ["expressions/compound-assignment", 15], ["expressions/logical-assignment", 10], ["expressions/delete", 15], ["expressions/this", 6],
  ["expressions/prefix-increment", 6], ["expressions/postfix-increment", 6], ["expressions/prefix-decrement", 6], ["expressions/postfix-decrement", 6], ["expressions/new", 8],
];
// Forms .rx removes (07 §3): an expression holding one is outcome c.
const REMOVED = new Set(["AssignmentExpression", "UpdateExpression", "ThisExpression", "FunctionExpression", "ClassExpression", "NewExpression", "YieldExpression", "AwaitExpression", "MetaProperty", "Super", "ImportExpression"]);
// The node types an expression of constants is built from.
const KEPT = new Set(["Literal", "TemplateLiteral", "TemplateElement", "TaggedTemplateExpression", "Identifier", "UnaryExpression", "BinaryExpression", "LogicalExpression", "ConditionalExpression",
  "ArrayExpression", "ObjectExpression", "Property", "SpreadElement", "ArrowFunctionExpression", "CallExpression", "MemberExpression", "ChainExpression", "SequenceExpression", "ParenthesizedExpression",
  "AssignmentPattern", "RestElement", "ArrayPattern", "ObjectPattern", "BlockStatement", "ReturnStatement", "ExpressionStatement", ...REMOVED]);
// Words of .rx a free name may not be declared as (its declaration would be another form).
const RX_WORDS = new Set("source effect action fn component context provide use pre peek latest pending deferred draft rows key type interface error import export if else for in loading errored fallback await throw catch guess refresh affects let const try return finally".split(" "));
// Globals with a constant's value: written as the constant, since JavaScript's globals are not in scope in .rx (UNBOUND).
// At most this many cases from one test (an old test checks one operator a dozen times).
const PER_FILE = 3;
// ...and a string test's every escape (S7.8.4_A4.1_T1 checks \b \t \n \v \f \r in turn): the lexer's own risk
const PER_FILE_STRINGS = 12;
const CONSTANTS = { NaN: "(0 / 0)", Infinity: "(1 / 0)" };

const strict = (code) => { try { new vm.Script(`"use strict";\n${code}`); return null; } catch (e) { return e; } };
const evaluate = (js) => vm.runInNewContext(`"use strict"; (${js}\n)`, {}, { timeout: 1000 });

/** The test's frontmatter: negative phase, flags, features. */
function meta(src) {
  const m = /\/\*---([\s\S]*?)---\*\//.exec(src); const y = m ? m[1] : "";
  return { negative: /negative:\s*\n\s*phase:\s*parse/.test(y), flags: (/flags:\s*\[([^\]]*)\]/.exec(y)?.[1] ?? "").split(",").map(s => s.trim()).filter(Boolean), features: (/features:\s*\[([^\]]*)\]/.exec(y)?.[1] ?? "").split(",").map(s => s.trim()).filter(Boolean), body: m ? src.slice(m.index + m[0].length) : src };
}

const walk = (n, f, parent) => { if (!n || typeof n.type !== "string") return; if (f(n, parent) === false) return; for (const [k, v] of Object.entries(n)) { if (k === "start" || k === "end") continue; if (Array.isArray(v)) v.forEach(x => x && walk(x, f, n)); else if (v && typeof v === "object" && typeof v.type === "string") walk(v, f, n); } };

/** What an expression is made of: its free names (those no arrow parameter binds), whether it holds a form .rx removes,
 *  a node type outside an expression of constants, and an arrow with a statement body (allowed only in imperative scope, SC-3; an empty one, `() => {}`, is not). */
function shape(node) {
  const free = new Set(); let removed = [], foreign = [], blockArrow = false, eq = false, regex = false;
  const bound = [];
  const visit = (n, scope) => {
    if (!n || typeof n.type !== "string") return;
    if (!KEPT.has(n.type)) foreign.push(n.type);
    if (REMOVED.has(n.type)) removed.push(n.type);
    if (n.type === "UnaryExpression" && n.operator === "delete") removed.push("delete");
    if (n.type === "ArrowFunctionExpression" && n.async) removed.push("async arrow");
    if (n.type === "BinaryExpression" && ["==", "!=", "===", "!=="].includes(n.operator)) eq = true;
    if (n.type === "Literal" && n.regex) regex = true;
    if (n.type === "ArrowFunctionExpression") {
      const names = new Set(); for (const p of n.params) walk(p, x => { if (x.type === "Identifier") names.add(x.name); });
      if (n.body.type === "BlockStatement" && n.body.body.length) blockArrow = true;   // `() => {}` holds no statement: the closure that does nothing, in either scope (07 §3)
      const inner = new Set([...scope, ...names]);
      for (const p of n.params) walk(p, (x, par) => { if (x.type === "AssignmentPattern") { visit(x.right, inner); return false; } });
      visit(n.body, inner); return;
    }
    if (n.type === "Identifier") { if (!scope.has(n.name)) free.add(n.name); return; }
    if (n.type === "MemberExpression") { visit(n.object, scope); if (n.computed) visit(n.property, scope); return; }
    if (n.type === "Property") { if (n.computed) visit(n.key, scope); visit(n.value, scope); if (n.kind !== "init" || n.method) foreign.push("method"); return; }
    for (const [k, v] of Object.entries(n)) { if (k === "start" || k === "end") continue; if (Array.isArray(v)) v.forEach(x => x && visit(x, scope)); else if (v && typeof v === "object" && typeof v.type === "string") visit(v, scope); }
  };
  visit(node, new Set(bound));
  return { free, removed, foreign, blockArrow, eq, regex };
}

/** `==`, `!=`, `===` and `!==` as .rx means them (07 §3, E-6): `===` is accepted as `==`, and `==` compares as `===` does
 *  (the runtime's `eq`: `Object.is`-like for atoms, `===` in JavaScript for constants) — Node's meaning of the .rx text. */
function spliceEq(text, node, at) {
  const ops = []; walk(node, n => { if (n.type === "BinaryExpression" && ["==", "!="].includes(n.operator)) ops.push(n); });
  let out = text; const edits = [];
  for (const n of ops) { const between = text.slice(n.left.end - at, n.right.start - at); const i = between.indexOf(n.operator); if (i < 0) return null; const p = n.left.end - at + i; if (text.slice(p, p + 3) === n.operator + "=") return null; edits.push([p, n.operator.length, n.operator + "="]); }
  for (const [p, len, s] of edits.sort((a, b) => b[0] - a[0])) out = out.slice(0, p) + s + out.slice(p + len);
  return out;
}

/** Candidates in a positive test: what `assert.sameValue(A, …)`, `assert.notSameValue(A, …)` or `assert(A)` tests, and the
 *  left side of the old tests' `if (A !== B) throw …`. */
/** A string or a template whose text holds an escape or a character past ASCII: what a lexer can get wrong. */
const escaped = (n) => (n.type === "TemplateLiteral" || n.type === "Literal" && typeof n.value === "string") && /[\\\u0080-\uffff]/.test(n.raw ?? n.quasis.map(q => q.value.raw).join(""));
function candidates(ast) {
  const out = [];
  walk(ast, n => {
    if (n.type === "CallExpression" && n.callee.type === "MemberExpression" && n.callee.object.type === "Identifier" && n.callee.object.name === "assert" && !n.callee.computed && ["sameValue", "notSameValue"].includes(n.callee.property.name) && n.arguments[0]) out.push(n.arguments[0]);
    if (n.type === "CallExpression" && n.callee.type === "Identifier" && n.callee.name === "assert" && n.arguments[0]) out.push(n.arguments[0]);
    if (n.type === "IfStatement" && n.test.type === "BinaryExpression" && ["!==", "!=", "===", "=="].includes(n.test.operator)) out.push(n.test.left);
    if (n.type === "IfStatement" && n.test.type === "BinaryExpression" && ["!==", "!=", "===", "=="].includes(n.test.operator) && escaped(n.test.right)) out.push(n.test.right);
    // what the generated tests hold elsewhere: the expected side of a string assertion (escapes), a template, a list or a
    // record with a spread, an arrow called where it is written
    if (n.type === "CallExpression" && n.callee.type === "MemberExpression" && n.callee.object.type === "Identifier" && n.callee.object.name === "assert" && n.arguments[1] && escaped(n.arguments[1])) out.push(n.arguments[1]);
    if (n.type === "TemplateLiteral" || (n.type === "ArrayExpression" || n.type === "ObjectExpression") && (n.elements ?? n.properties).some(x => x?.type === "SpreadElement") || n.type === "CallExpression" && n.callee.type === "ArrowFunctionExpression") out.push(n);
  });
  return out;
}

/** A negative (parse) test's statement, when it is one expression on one line. */
function negativeExpr(body) {
  const lines = body.replace(/\$DONOTEVALUATE\(\);?/g, "").split("\n").map(l => l.replace(/\s+$/, "")).filter(l => l.trim() && !/^\s*\/\//.test(l));
  if (lines.length !== 1) return null;
  const t = lines[0].trim().replace(/;$/, "");
  if (/^((var|let|const|function|class|if|for|while|do|switch|try|return|throw|import|export|async|yield|await)\b|\{|[A-Za-z_$][\w$]*\s*:)/.test(t) || /\/\*/.test(t)) return null;
  return t;
}

const program = (expr, sources) => `export default component App() {\n${sources.map(n => `  source ${n} := 0\n`).join("")}  v = ${expr}\n  w = str(v)\n  <p>{w}</p>\n}\n`;

const cases = []; const seen = new Set(); const skipped = {};
const skip = (why) => { skipped[why] = (skipped[why] ?? 0) + 1; };
for (const [dir, cap] of DIRS) {
  const abs = join(root, "test/language", dir);
  const files = []; const list = d => { for (const e of readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name < b.name ? -1 : 1)) { if (e.isDirectory()) list(join(d, e.name)); else if (e.name.endsWith(".js") && !e.name.includes("_FIXTURE")) files.push(join(d, e.name)); } };
  list(abs);
  const found = [];
  for (const f of files) {
    const rel = relative(root, f); const src = readFileSync(f, "utf8"); const m = meta(src);
    if (m.flags.includes("noStrict") || m.flags.includes("module") || m.flags.includes("async") || m.flags.includes("raw") && !m.negative) { skip("sloppy-only, module, async or raw test"); continue; }
    const push = (c) => { if (seen.has(c.expr) || found.some(x => x.expr === c.expr)) { skip("an expression another test gave"); return; } found.push({ ...c, test262: rel, category: dir }); };
    if (m.negative) {
      const e = negativeExpr(m.body); if (e === null) { skip("negative test: not one expression on one line"); continue; }
      if (!strict(m.body) || !strict(`void (${e}\n);`)) { skip("negative test: Node parses it in strict mode"); continue; }
      push({ outcome: "c", why: "JavaScript refuses it (a strict-mode SyntaxError)", expr: e }); continue;
    }
    let ast; try { ast = parseAst(src); } catch { skip("positive test oxc does not parse"); continue; }
    let k = 0, taken = 0;
    for (const node of candidates(ast)) {
      k++;
      const text = src.slice(node.start, node.end);
      let probe; try { probe = parseAst(`(${text}\n);`).body[0]?.expression; } catch { probe = null; }
      if (!probe || probe.type !== node.type) { skip("candidate whose text does not reparse alone"); continue; }
      if (/\n/.test(text.replace(/`(?:\\[\s\S]|\$\{[^}]*\}|[^`\\])*`/g, "``"))) { skip("candidate spanning lines (a line break ends a declaration in .rx)"); continue; }
      const s = shape(node);
      if (s.foreign.length) { skip(`candidate with ${[...new Set(s.foreign)].join(", ")}`); continue; }
      const removed = [...new Set([...s.removed, ...(s.blockArrow ? ["an arrow with a statement body (SC-3)"] : [])])];
      if (removed.length) {
        const names = [...s.free].filter(x => x !== "undefined");
        if (names.some(x => RX_WORDS.has(x) || x in CONSTANTS || /^[A-Z]/.test(x) || x === "assert" || x.startsWith("$"))) { skip("removed form over a global or a word of .rx"); continue; }
        push({ outcome: "c", why: `.rx removes ${removed.join(", ")} (07 §3)`, expr: text, sources: names }); break;
      }
      const others = [...s.free].filter(x => x !== "undefined" && !(x in CONSTANTS));
      if (others.length) { skip("candidate over a variable or a global"); continue; }
      // the constants' globals written as their values
      let expr = text; const edits = []; walk(node, (x, par) => { if (x.type === "Identifier" && x.name in CONSTANTS && !(par?.type === "MemberExpression" && par.property === x && !par.computed) && !(par?.type === "Property" && par.key === x && !par.computed && !par.shorthand)) edits.push(x); });
      for (const x of edits.sort((a, b) => b.start - a.start)) expr = expr.slice(0, x.start - node.start) + CONSTANTS[x.name] + expr.slice(x.end - node.start);
      // the value Node gives the same text, as .rx means it
      let js = expr, outcome = "a", why = "constants, with operators whose meaning .rx keeps: Node's value";
      if (s.eq) {
        let reparsed; try { reparsed = parseAst(`(${expr}\n);`).body[0].expression; } catch { skip("candidate whose rewrite does not reparse"); continue; }
        js = spliceEq(expr, reparsed, reparsed.start); if (js === null) { skip("candidate whose ==/!= could not be rewritten"); continue; }
        outcome = "b"; why = "`==`/`!=` compare as `===`/`!==` and `===`/`!==` are accepted as them (07 §3, E-6): Node's value of the text with `===`/`!==`";
      }
      let value; try { value = evaluate(js); } catch (e) { skip("candidate Node throws on"); continue; }
      if (typeof value === "function" || typeof value === "symbol") { skip("candidate whose value is a function or a symbol"); continue; }
      if (taken >= (/string|template/.test(dir) ? PER_FILE_STRINGS : PER_FILE)) break;
      taken++;
      push({ outcome, why, expr, js: js === expr ? undefined : js, rewrites: edits.length ? edits.map(x => `${x.name} → ${CONSTANTS[x.name]}`).filter((x, i, a) => a.indexOf(x) === i) : undefined });
    }
  }
  // at most `cap` of the directory's cases, spread evenly over its tests (in file order), so that one long test does not
  // fill the directory's share
  const step = Math.max(1, found.length / cap);
  for (let i = 0; i < Math.min(cap, found.length); i++) { const c = found[Math.floor(i * step)]; if (seen.has(c.expr)) { skip("an expression another test gave"); continue; } seen.add(c.expr); cases.push(c); }
  if (found.length > cap) skipped["over the directory's share"] = (skipped["over the directory's share"] ?? 0) + found.length - cap;
}

// the files: one .rx per case, under its directory
const corpus = join(here, "corpus"); rmSync(corpus, { recursive: true, force: true });
const names = new Map();
for (const c of cases) {
  const base = basename(c.test262, ".js"); const dir = c.category.replace(/^(literals|expressions)\//, "$1-");
  let id = `${dir}/${base}`; let i = 1; while (names.has(id)) id = `${dir}/${base}.${++i}`; names.set(id, c);
  c.id = id; c.file = `corpus/${id}.rx`;
  mkdirSync(join(corpus, dir), { recursive: true });
  writeFileSync(join(here, c.file), `// test262 ${c.test262} @ ${pin.slice(0, 12)} — outcome ${c.outcome}: ${c.why}\n${program(c.expr, c.sources ?? [])}`);
}
const out = cases.map(({ id, file, test262, category, outcome, why, expr, js, rewrites, sources }) => ({ id, file, test262, category, outcome, expr, ...(js ? { js } : {}), ...(rewrites ? { rewrites } : {}), ...(sources?.length ? { sources } : {}), why }));
writeFileSync(join(here, "cases.json"), JSON.stringify({ test262: pin, cases: out }, null, 1) + "\n");
const by = (k) => Object.entries(out.reduce((a, c) => (a[c[k]] = (a[c[k]] ?? 0) + 1, a), {})).map(([x, n]) => `${x} ${n}`).join(", ");
console.log(`${out.length} cases from test262 @ ${pin}\n  by outcome: ${by("outcome")}\n  by category: ${by("category")}\n  left out: ${Object.entries(skipped).map(([w, n]) => `${w} ${n}`).join("; ")}`);
