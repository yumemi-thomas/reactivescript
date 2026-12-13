// The mutator of ref/mutants (README.md): small edits of a module's text, drawn deterministically. What it makes of a
// module depends only on the module's path, its text, the operator, the seed and how many are asked: a module that is
// added or changed moves no other module's mutants. Each operator lists every place it can edit (a candidate), and a
// generator seeded by (seed, path, operator) picks `per` distinct ones; two picks giving the same text count once.
//   mutate(rel, text, { per, seed }) → [{ op, k, at, from, to, text }]
import { createHash } from "node:crypto";

/** The operators, in the order the report lists them. `parser`: its verdicts depend on what the lexer and parser accept of
 *  number literals, operators and unary forms, which are being changed (README.md). */
export const OPS = {
  "delete-token": "a token deleted",
  "swap-tokens": "two adjacent tokens swapped",
  "binary-op": "a binary operator replaced by another",
  "drop-bracket": "one of ( ) [ ] { } deleted",
  "assign-swap": "`:=` written `=`, or `=` written `:=`",
  "rename-fresh": "one occurrence of a name renamed to a name nothing binds",
  "rename-other": "one occurrence of a name renamed to another name of the module",
  "rename-word": "one occurrence of a name renamed to a word of the language (a keyword, a function of the language)",
  "keyword-swap": "a keyword replaced by another",
  "dup-line": "a line duplicated",
  "delete-line": "a line deleted",
  "swap-lines": "two adjacent lines swapped",
  "remove-key": "a record's entry, a type's field, or a list's `key` removed",
  "literal": "a literal changed (a number, a string emptied, true/false, null/undefined)",
  "number-form": "a number written in another form (hex, BigInt, exponent, separators, a leading or trailing dot, a leading zero)",
  "insert-unary": "a unary operator put before an operand (! - + ~ typeof void)",
  "insert-stmt": "a statement JavaScript writes put first in a block of statements (a `switch` whose case assigns, `n++`, `new`, `as`, a `let` reassigned)",
};
export const PARSER_DEPENDENT = new Set(["number-form", "insert-unary", "binary-op"]);

const KEYWORDS = new Set(["source", "effect", "component", "ref", "await", "latest", "loading", "errored", "fallback", "deferred", "action", "guess", "refresh", "affects", "if", "else", "pre", "peek", "fn", "let", "for", "in", "true", "false", "undefined", "null", "provide", "context", "use", "import", "export", "pure", "return", "type", "interface", "try", "catch", "finally", "throw", "portal", "from", "as", "key", "bind", "scope", "all", "typeof", "void", "new", "this", "delete"]);
const SWAPPABLE = ["source", "effect", "action", "fn", "component", "let", "export", "pure", "peek", "latest", "await", "provide", "context", "type", "return", "if", "for", "ref", "guess", "refresh"];
const WORDS = ["peek", "latest", "source", "effect", "await", "refresh", "loading", "errored", "str", "len", "map", "filter", "sum", "fetch", "fail", "log", "until", "onSettled", "key", "this", "undefined"];
const BINARY = ["+", "-", "*", "/", "%", "**", "==", "!=", "===", "!==", "<", ">", "<=", ">=", "&&", "||", "??", "&", "|", "^", "<<", ">>", ">>>", "in", "instanceof"];
const UNARY = ["!", "-", "+", "~", "typeof ", "void ", "!!", "- -"];
/** 2026-11-30 (the fourth review's N4-2: `switch (n) { case 2: n = 3 }` hung the crate's parser): the statements a
 *  JavaScript hand writes, `N` a name of the module — each a parse error, a refusal or a program, never a hang. */
const STMTS = ["switch (N) { case 2: N = 3 }", "switch (N) { case 1: { N = 2; break } }", "switch (N) { default: N += 1 }", "switch (N) { case 1: break; case 2: }", "switch (N) { case 1: N++; break }", "let t = N; t = 3", "let q = new Date(N)", "let r = N as number", "N++", "const [a, b] = N", "if (N) N = 1", "switch (N) { case N: return }"];
const PUNCT = [">>>=", "...", "===", "!==", "**=", ">>>", "<<=", ">>=", "&&=", "||=", "??=", ":=", "=>", "==", "!=", "<=", ">=", "&&", "||", "??", "?.", "**", "++", "--", "+=", "-=", "*=", "/=", "%=", "<<", ">>", "</", "/>"];

/** Tokens of a module, roughly: identifiers, numbers, strings, templates, punctuation; comments and white space are skipped.
 *  Markup text is read as the words it holds. Good enough to say where an edit goes: what the edit makes is the mutant. */
export function tokens(src) {
  const out = []; let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (src.startsWith("//", i)) { const j = src.indexOf("\n", i); i = j < 0 ? src.length : j; continue; }
    if (src.startsWith("/*", i)) { const j = src.indexOf("*/", i + 2); i = j < 0 ? src.length : j + 2; continue; }
    const s = i;
    if (/[A-Za-z_$]/.test(c)) { while (i < src.length && /[\w$]/.test(src[i])) i++; out.push({ s, e: i, kind: "ident", t: src.slice(s, i) }); continue; }
    if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(src[i + 1] ?? ""))) { while (i < src.length && /[\w.]/.test(src[i]) && !(src[i] === "." && src[i + 1] === ".")) i++; out.push({ s, e: i, kind: "num", t: src.slice(s, i) }); continue; }
    if (c === '"' || c === "'") { i++; while (i < src.length && src[i] !== c && src[i] !== "\n") i += src[i] === "\\" ? 2 : 1; i = Math.min(src.length, i + 1); out.push({ s, e: i, kind: "str", t: src.slice(s, i) }); continue; }
    if (c === "`") {
      i++; let depth = 0;
      while (i < src.length) { if (src[i] === "\\") { i += 2; continue; } if (depth === 0 && src[i] === "`") break; if (src.startsWith("${", i)) { depth++; i += 2; continue; } if (depth && src[i] === "}") depth--; i++; }
      i = Math.min(src.length, i + 1); out.push({ s, e: i, kind: "tmpl", t: src.slice(s, i) }); continue;
    }
    const p = PUNCT.find(x => src.startsWith(x, i)) ?? c; i += p.length; out.push({ s, e: i, kind: "punct", t: p });
  }
  return out;
}

/** A 32-bit generator (mulberry32) seeded by a string's hash. */
function rng(key) {
  let a = createHash("sha256").update(key).digest().readUInt32LE(0);
  return (n) => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % n; };
}

const isName = (t) => t.kind === "ident" && !KEYWORDS.has(t.t);
const edit = (at, from, to) => ({ at, from, to });
/** The lines that hold code (not blank, not only a comment), as [start, end) without the line break. */
function codeLines(src) {
  const out = []; let s = 0;
  for (const line of src.split("\n")) { const tr = line.trim(); if (tr && !tr.startsWith("//")) out.push([s, s + line.length]); s += line.length + 1; }
  return out;
}
/** Where a value ends, from `i`: the next `,` `;` `}` `)` `]` or line break at depth 0. */
function valueEnd(src, i) {
  let depth = 0;
  for (; i < src.length; i++) {
    const c = src[i];
    if (c === '"' || c === "'" || c === "`") { const q = c; i++; while (i < src.length && src[i] !== q) i += src[i] === "\\" ? 2 : 1; continue; }
    if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) { if (depth === 0) return i; depth--; }
    else if (depth === 0 && (c === "," || c === ";" || c === "\n")) return i;
  }
  return i;
}

/** Every candidate edit of one operator over a module: `{ at, from, to }` (replace `from`, found at `at`, by `to`), or a
 *  function of the generator that makes one (an operator whose replacement is drawn). */
function candidates(op, src, toks) {
  const names = [...new Set(toks.filter(isName).map(t => t.t))].sort();
  switch (op) {
    case "delete-token": return toks.map(t => edit(t.s, t.t, ""));
    case "swap-tokens": return toks.slice(1).map((t, i) => [toks[i], t]).filter(([a, b]) => a.t !== b.t).map(([a, b]) => edit(a.s, src.slice(a.s, b.e), b.t + src.slice(a.e, b.s) + a.t));
    case "binary-op": return toks.filter(t => BINARY.includes(t.t) && (t.kind === "punct" || t.t === "in")).flatMap(t => BINARY.filter(b => b !== t.t && b !== "instanceof").map(b => edit(t.s, t.t, /^[a-z]/.test(b) ? ` ${b} ` : b)));
    case "drop-bracket": return toks.filter(t => "()[]{}".includes(t.t) && t.t.length === 1).map(t => edit(t.s, t.t, ""));
    case "assign-swap": return toks.filter(t => t.t === ":=" || t.t === "=").map(t => edit(t.s, t.t, t.t === ":=" ? "=" : ":="));
    case "rename-fresh": return toks.filter(isName).map(t => edit(t.s, t.t, `${t.t}Q`));
    case "rename-other": return toks.filter(isName).flatMap(t => names.filter(n => n !== t.t).map(n => edit(t.s, t.t, n)));
    case "rename-word": return toks.filter(isName).flatMap(t => WORDS.filter(n => n !== t.t).map(n => edit(t.s, t.t, n)));
    case "keyword-swap": return toks.filter(t => t.kind === "ident" && SWAPPABLE.includes(t.t)).flatMap(t => SWAPPABLE.filter(w => w !== t.t).map(w => edit(t.s, t.t, w)));
    case "dup-line": return codeLines(src).map(([s, e]) => edit(s, src.slice(s, e), `${src.slice(s, e)}\n${src.slice(s, e)}`));
    case "delete-line": return codeLines(src).map(([s, e]) => edit(s, src.slice(s, e) + (src[e] === "\n" ? "\n" : ""), ""));
    case "swap-lines": { const ls = codeLines(src); return ls.slice(1).map((b, i) => [ls[i], b]).filter(([a, b]) => src.slice(a[0], a[1]).trim() !== src.slice(b[0], b[1]).trim()).map(([a, b]) => edit(a[0], src.slice(a[0], b[1]), src.slice(b[0], b[1]) + src.slice(a[1], b[0]) + src.slice(a[0], a[1]))); }
    case "remove-key": {
      const out = [];
      for (const m of src.matchAll(/\bkey\s+[A-Za-z_$][\w$]*\s*/g)) out.push(edit(m.index, m[0], ""));
      for (const m of src.matchAll(/\s+key=\{[^}\n]*\}/g)) out.push(edit(m.index, m[0], ""));
      // `name: value` in a record or a type, with the separator after it; not `:=`, not a ternary's `? a : b`
      for (const m of src.matchAll(/([{,;]\s*)([A-Za-z_$][\w$]*\??)\s*:(?!=)/g)) {
        const s = m.index + m[1].length, end = valueEnd(src, m.index + m[0].length); const sep = /[,;]/.test(src[end] ?? "") ? 1 : 0;
        if (end > s) out.push(edit(s, src.slice(s, end + sep), ""));
      }
      return out;
    }
    case "literal": return toks.flatMap(t => t.kind === "num" ? [edit(t.s, t.t, t.t === "0" ? "1" : "0"), ...(/^\d+$/.test(t.t) ? [edit(t.s, t.t, String(Number(t.t) + 1))] : [])]
      : t.kind === "str" && t.t.length > 2 ? [edit(t.s, t.t, t.t[0] + t.t[0])]
      : t.t === "true" ? [edit(t.s, t.t, "false")] : t.t === "false" ? [edit(t.s, t.t, "true")] : t.t === "null" ? [edit(t.s, t.t, "undefined")] : t.t === "undefined" ? [edit(t.s, t.t, "null")] : []);
    case "number-form": return toks.filter(t => t.kind === "num" && /^\d+(\.\d+)?$/.test(t.t)).flatMap(t => {
      const v = Number(t.t), int = /^\d+$/.test(t.t);
      const forms = int ? [`0x${v.toString(16)}`, `0b${v.toString(2)}`, `0o${v.toString(8)}`, `${t.t}n`, `${t.t}e0`, `${t.t}.`, `${t.t}.0`, `0${t.t}`, t.t.length > 1 ? `${t.t[0]}_${t.t.slice(1)}` : `${t.t}_`, `${t.t}E+0`]
        : [`${t.t}e0`, t.t.startsWith("0.") ? t.t.slice(1) : `${t.t}0`, `${t.t}n`, t.t.replace(".", "._"), `${t.t}.`];
      return forms.filter(f => f !== t.t).map(f => edit(t.s, t.t, f));
    });
    case "insert-stmt": {
      // after each `{` that opens a block of statements: an arrow's body, an apply's, an action's
      const at = toks.flatMap((t, i) => t.t === "{" && (toks[i - 1]?.t === "=>" || (toks[i - 1]?.t === ")" && /\b(effect|action)\b/.test(src.slice(src.lastIndexOf("\n", t.s) + 1, t.s)))) ? [t.e] : []);
      return at.flatMap(i => names.flatMap(n => STMTS.map(f => edit(i, "", ` ${f.replaceAll("N", n)};`))));
    }
    case "insert-unary": return toks.filter(t => t.kind === "num" || t.kind === "str" || isName(t) || t.t === "(").flatMap(t => UNARY.map(u => edit(t.s, "", u)));
  }
  throw new Error(`unknown operator ${op}`);
}

/** The mutants of a module: for each operator, `per` distinct texts, each from one candidate edit. */
export function mutate(rel, src, { per = 1, seed = "rx-mutants-1", ops = Object.keys(OPS) } = {}) {
  const toks = tokens(src); const out = [];
  for (const op of ops) {
    const cs = candidates(op, src, toks); const pick = rng(`${seed}\0${rel}\0${op}`); const seen = new Set([src]);
    const order = cs.map((_, i) => i);
    for (let i = order.length - 1; i > 0; i--) { const j = pick(i + 1); [order[i], order[j]] = [order[j], order[i]]; }   // a seeded shuffle
    let k = 0;
    for (const i of order) {
      if (k >= per) break;
      const c = cs[i]; if (src.slice(c.at, c.at + c.from.length) !== c.from) throw new Error(`${rel} ${op}: an edit that does not apply at ${c.at}`);
      const text = src.slice(0, c.at) + c.to + src.slice(c.at + c.from.length);
      if (seen.has(text)) continue; seen.add(text);
      out.push({ op, k: k++, at: c.at, line: src.slice(0, c.at).split("\n").length, from: c.from, to: c.to, text });
    }
  }
  return out;
}
/** A mutant's identity: its operator and a hash of where it is and what it is — the same text of the same module is the same
 *  case, whichever run made it. */
export const idOf = (rel, op, text) => `${op}-${createHash("sha256").update(`${rel}\0${text}`).digest("hex").slice(0, 12)}`;
