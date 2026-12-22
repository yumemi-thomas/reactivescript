// Hand-rolled scanner/parser for the abstract syntax (spec/02-core.md §1).
import { KEY_ROW, TAG, type Decl, type Expr, type Markup, type Param, type Program, type Stmt, type Target } from "./ast.ts";
import type { Shape as ContentShape } from "./content.ts";
import { contentShapeOf } from "./signature.ts";
import { settle, steps, valueOf } from "./locals.ts";
import { asksTogether, PROMISE_ALL } from "./awaits.ts";

/** A parse error; `code` names the habit it looks like when `hint` recognises one (guide/diagnostics.md), else `PARSE`. */
export class ParseError extends Error { code = "PARSE"; at = 0; }   // at: where

const JS_APIS = /\b(useState|useReducer|useMemo|useCallback|useEffect|useRef|createSignal|createMemo|createEffect|createStore|createResource|createAsync)\s*\(/;
// JSX as a value (2026-12-22): what stands before the tag says which form of the view was meant
const MAP_BEFORE = /([A-Za-z_$][A-Za-z0-9_$.]*)\??\.(?:map|flatMap)\(\s*\(?\s*([A-Za-z_$][A-Za-z0-9_$]*)[^()]*\)?\s*=>(?:\s*\{\s*(?:return)?)?$/;
const TEST_BEFORE = /\{\s*([^{}\n]{1,40}?)\s*(&&|\|\||\?\?|\?)$/;
const FIELD_BEFORE = /[{,]\s*([A-Za-z_$][A-Za-z0-9_$]*)\s*:$/;
function markupHint(src: string, i: number): string {
  const before = src.slice(0, i).replace(/[\s(]+$/, "");
  const say = (form: string) => `markup is not a value in .rx, and has no place inside an expression: ${form}`;
  const map = MAP_BEFORE.exec(before);
  if (map) return say(`a list is shown with \`{for ${map[2]} in ${map[1]} { … }}\``);
  const test = TEST_BEFORE.exec(before), c = test && !test[1].includes("?") ? test[1] : "c";
  if (before.endsWith("&&")) return say(`what shows under a condition is written \`{if ${c} { … }}\``);
  if (before.endsWith("||")) return say(`what shows otherwise is written \`{if ${c} { … } else { … }}\``);
  if (before.endsWith("??")) return say(`what shows when there is none is written \`{if ${c} == null { … } else { … }}\``);
  const field = FIELD_BEFORE.exec(before);
  if (field) {
    const tag = /^<([A-Z][A-Za-z0-9_$.]*)/.exec(src.slice(i));
    return say(tag ? `a field is given the component itself, \`${field[1]}: ${tag[1]}\`` : `a field is given a component that shows it, \`${field[1]}: Shown\` with \`component Shown() { … }\``);
  }
  if (/[?:]$/.test(before)) return say(`one view or another is written \`{if ${c} { … } else { … }}\``);
  return say("what renders is a component, `component Row(props) { <li>…</li> }`, shown with `<Row />`");
}
/** What a parse failure at `i` most likely meant, when the line reads like JavaScript, React or Solid: `[code, text]`.
 *  `src/scan.rs` `hint` is the same function. */
export function hint(src: string, i: number, msg: string): [string, string] | null {
  // `n++` and `n--` read as an operator with nothing after it
  const done = src.slice(0, i).trimEnd();
  if (msg === "expression" && (done.endsWith("--") || done.length === i && done.endsWith("+") && src[i] === "+")) return hint(src, done.length - (done.endsWith("+") ? 1 : 2), "");
  const rest = src.slice(i);
  if (msg === "expected ')'" && /^in\s/.test(rest)) return ["PARSE", "RX has no `in` operator here. Give both alternatives a field such as `ok` and branch on `answer.ok`, or import a pure JS predicate."];
  if ((msg === "expression" || msg === "expected '}'") && /^<(>|[A-Za-z][A-Za-z0-9_$.-]*([\s/>]|$))/.test(rest)) return ["JS_MARKUP", markupHint(src, i)];
  const made = /(?:^|[^A-Za-z0-9_$.])new\s+$/.test(src.slice(0, i)) ? /^[A-Za-z_$][A-Za-z0-9_$.]*/.exec(rest) : /^new\s+([A-Za-z_$][A-Za-z0-9_$.]*)/.exec(rest);
  if (made) {
    const cls = made[made.length - 1];
    return ["JS_NEW", `\`new\` is not .rx: ` + (cls === "Set" || cls === "WeakSet" ? "a set of values is a list, asked with `xs.includes(x)`, or a record of flags, `seen[id]`"
      : cls === "Map" || cls === "WeakMap" ? "a map is a record, `byId[id]`" : `make it in JavaScript, in a function the module imports, \`export fn make${cls.slice(cls.lastIndexOf(".") + 1)}(): …\` in its \`.d.rx\``)];
  }
  if (msg === "expected '='" && /^key\s+[A-Za-z_$][A-Za-z0-9_$]*\s*:/.test(rest)) return ["PARSE", "the type goes before the key: `source rows: Row[] key id := []`"];
  const at = rest.length && !/^\s*$/.test(rest.split("\n")[0]) ? i : src.slice(0, i).trimEnd().length - 1;
  const p = Math.max(0, at);
  const lineStart = (k: number) => src.slice(0, k).lastIndexOf("\n") + 1;
  const line = src.slice(lineStart(p), (src.indexOf("\n", p) + 1 || src.length + 1) - 1).trim();
  const before = src.slice(lineStart(i), i);
  const name = /([A-Za-z_$][A-Za-z0-9_$.]*)\s*$/.exec(before)?.[1] ?? "x";
  if (rest.startsWith(":=") && ["latest", "peek", "pre", "await", "use", "throw"].includes(name))
    return ["PARSE", "`" + name + "` starts an expression here. Rename the source and its uses, for example to `" + name + "Value`"];
  if (msg.startsWith("W-2") && rest.startsWith(":=") && /=>\s*[A-Za-z_$][A-Za-z0-9_$.]*\s*$/.test(before))
    return ["REACTIVE_WRITE_IN_OWNED_SCOPE", `an arrow that writes takes a braced body, \`() => { ${name} := … }\`: an expression-bodied arrow is a pure function (SC-3)`];
  if (/^(\+\+|--|(\*\*|\|\||&&|\?\?|[-+*\/%])=|=(?![=>]))/.test(rest))
    return ["ASSIGNMENT", `a source is written with \`:=\`, as a statement in a handler or action: \`${name} := ${name} + 1\`, or \`${name} := v => v + 1\` (W-1, W-6); .rx has no \`=\`, \`+=\` or \`++\` on state${/[.[]/.test(name) ? "" : `. A local (\`let ${name} = …\` in the same body) takes \`${name} = ${name} + 1\`, written out`}`];
  if (/^(export\s+)?(default\s+)?(async\s+)?function\b/.test(line))
    return ["JS_FUNCTION", "`function` is not .rx: a pure function is `fn f(x) => …`, one that writes or awaits is `action f(x) { … }`, one that renders is `component F(props) { … }`"];
  const local = /^(let|var)\b/.exec(line);
  if (local)
    return ["JS_LOCAL", `\`${local[1]}\` declares a local only in a handler or action body: in a component or at a module's top level, state is \`source x := …\` and a value computed from others is an equation, \`x = …\``];
  if (/^return\b/.test(line))
    return ["JS_RETURN", "a component has no `return`: its body is declarations, then its markup"];
  const api = JS_APIS.exec(line);
  if (api)
    return ["JS_API", `\`${api[1]}\` is not .rx: state is \`source x := …\`, a value computed from others is \`x = …\`, a side effect is \`effect (x) { … }\``];
  return null;
}
let viewAt = 0;
/** The offset where a program's view begins (after its last declaration) — for tools that edit programs. */
export function viewStart(src: string): number { parseProgram(src); return viewAt; }

/** (2026-12-18, CP-9a) the deepest a parse may nest: the checkers walk what it builds by recursion, and their cost
 *  grows with it. Real modules stay under a third of it (eval/results/callback-followups-2026-12-18). The crate's. */
export const NEST_LIMIT = 256;
/** One level deeper for what `f` parses. */
function nested<T>(c: Cursor, f: () => T): T { c.enter(); try { return f(); } finally { c.depth--; } }
class Cursor {
  i = 0;
  pendingStmts: Stmt[] = [];           // a destructuring `let` (07 §5) is several statements: the rest of them, after the first
  imported = new Set<string>();        // the names this module imports so far (a hook's pair is a habit only when it is not one of them)
  temps = 0;                           // `$$n`: the bound value of a destructuring whose right side is not a name (RG-4b)
  depth = 0;                           // (2026-12-18) how many brackets, operators, blocks and markup levels the parse is inside
  // 07 §5b: the parse is where a closure's block may stand for the value it computes (a fn, an equation), not in a handler or an action
  values = false;
  arm = false;                         // the first arm of `c ? a : b`: `(x): T => e` is an arrow there only if the conditional's `:` still follows
  scope: string[] = [];                // the names bound around the cursor, the innermost last: `x = e` in an arrow never means one of them
  sources = new Set<string>();         // every `source` of the module …
  steps: [string, number][] = [];      // … and each name an arrow's block bound with `x = e` (where): never the same one
  consts = new Set<Stmt>();            // 07 §5a: the `const` statements, and where the `=` of each `x = e` statement is
  assigns = new Map<Stmt, number>();
  src: string;
  constructor(src: string) { this.src = src; }
  // (2026-12-18, CP-9 cost) the line last answered, and where: the next is counted from there, not from the file's start
  // (n declarations were n²/2 characters counted). The crate's \`line_at\`.
  private lineAt: [number, number] = [0, 1];
  get line() {
    const i = Math.min(this.i, this.src.length), [at, line] = this.lineAt;
    let n = line;
    if (i >= at) { for (let j = at; j < i; j++) if (this.src.charCodeAt(j) === 10) n++; }
    else { for (let j = i; j < at; j++) if (this.src.charCodeAt(j) === 10) n--; }
    this.lineAt = [i, n];
    return n;
  }
  eof() { return this.i >= this.src.length; }
  peek(n = 0) { return this.src[this.i + n] ?? ""; }
  ws(newlines = true) {
    for (;;) {
      const c = this.peek();
      if (c === " " || c === "\t" || c === "\r" || (newlines && c === "\n")) this.i++;
      else if (c === "/" && this.peek(1) === "/") { while (!this.eof() && this.peek() !== "\n") this.i++; }
      else if (c === "/" && this.peek(1) === "*") { const j = this.src.indexOf("*/", this.i + 2); this.i = j < 0 ? this.src.length : j + 2; }
      else break;
    }
  }
  startsWith(s: string) { return this.src.startsWith(s, this.i); }
  eat(s: string) { if (this.startsWith(s)) { this.i += s.length; return true; } return false; }
  expect(s: string) { if (!this.eat(s)) this.fail(`expected '${s}'`); }
  fail(msg: string): never {
    const h = hint(this.src, this.i, msg);
    const near = this.src.slice(this.i, this.i + 20).split("\n")[0];
    const e = new ParseError(`line ${this.line}: ${msg} ${near.trim() ? `near '${near}'` : "at the end of the line"}${h ? ` — ${h[1]}` : ""}`);
    if (h) e.code = h[0];
    e.at = this.i;
    throw e;
  }
  /** `fail`, under a code of its own: the text reads, and says something no contract keeps. */
  refuse(code: string, msg: string): never { const e = new ParseError(`line ${this.line}: ${msg}`); e.code = code; e.at = this.i; throw e; }
  /** (2026-12-18, CP-9a) one level deeper; past `NEST_LIMIT` the text is refused (NESTING_TOO_DEEP), never read
   *  partly. The caller takes the level back (`nested`, or a chain's own `depth = base`). */
  enter() {
    if (++this.depth > NEST_LIMIT) { this.depth--; this.refuse("NESTING_TOO_DEEP", `this code nests more than ${NEST_LIMIT} levels deep (brackets, operators, closures, blocks and markup counted together), more than RX reads — name an inner part (\`let part = …\`, or an equation) and use the name`); }
  }
  ident(): string | null {
    const m = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(this.src.slice(this.i));
    if (!m) return null;
    this.i += m[0].length;
    return m[0];
  }
  tagName(): string | null {                                          // JSX names: `my-element`, `data-id`, `on:click`
    const m = /^[A-Za-z_$][A-Za-z0-9_$:.-]*/.exec(this.src.slice(this.i));
    if (!m) return null; this.i += m[0].length; return m[0];
  }
  peekIdent(): string | null {
    const m = /^[A-Za-z_$][A-Za-z0-9_$]*/.exec(this.src.slice(this.i));
    return m ? m[0] : null;
  }
  keyword(k: string) {
    const save = this.i;
    if (this.ident() === k && !/[A-Za-z0-9_$]/.test(this.peek())) return true;
    this.i = save; return false;
  }
}

/** A TypeScript type, kept as text: balanced up to a depth-0 stop (`=`, `:=`, `,`, `)`, `=>`, `{` when `braceStops`). 07 §2. */
/** A type's text, up to where the declaration goes on. `=>` inside brackets is a function type, as it is anywhere in a
 *  type alias (`arrows`); elsewhere at the top it starts a body (`fn f(): T => …`), unless what stands before it can only be a
 *  function type's parameters (`fn f(): (x: number) => number => …`, 2026-12-21: `(x: number)` was the type). */
function parseType(c: Cursor, braceStops = false, arrows = false): string {
  const start = c.i; let depth = 0, member = start;
  while (!c.eof()) {
    const ch = c.peek();
    if (c.startsWith("=>") && (depth > 0 || arrows || onlyParameters(c.src.slice(member, c.i)))) { c.i += 2; if (depth === 0) member = c.i; continue; }
    if (depth === 0 && (ch === "|" || ch === "&")) member = c.i + 1;
    // 07 §3: a union or an intersection goes on over a line break, before its `|` or after it
    if (depth === 0 && ch === "\n" && goesOn(c, start)) { c.ws(); continue; }
    // a record type: up to its brace, where something that can follow a type comes next (the body, `=>`, `[]`, `|`)
    if (braceStops && ch === "{" && depth === 0 && (/(^|[|&])$/.test(c.src.slice(start, c.i).trimEnd()) || !c.src.slice(member, c.i).trim())) {
      const end = closesAt(c.src, c.i);
      if (end !== undefined && /^\s*([{[|&]|=>)/.test(c.src.slice(end + 1))) { c.i = end + 1; continue; }
    }
    if (depth === 0) {
      if (c.startsWith("//") || c.startsWith("=>") || c.startsWith(":=") || ch === "=" || ch === "," || ch === ")" || ch === ";" || ch === "\n" || (braceStops && ch === "{")) break;
    }
    if (ch === '"' || ch === "'" || ch === "`") {   // a string literal type is one token: a `//`, `,` or `)` inside it does not end the type
      c.i++; while (!c.eof() && c.peek() !== ch && c.peek() !== "\n") { if (c.peek() === "\\") c.i++; c.i++; } if (!c.eof() && c.peek() === ch) c.i++; continue;
    }
    if (ch === "(" || ch === "[" || ch === "{" || ch === "<") depth++;
    else if (ch === ")" || ch === "]" || ch === "}" || ch === ">") depth--;
    c.i++;
  }
  const t = stripTypeComments(c.src.slice(start, c.i)).trim(); if (!t) c.fail(braceStops && c.peek() === "{" ? "a record type given to a fn's answer is named first (`type Counts = { … }`, then `): Counts =>`), as `{` here starts the body" : "type"); return t;
}
/** Whether a type's text can only be the parameters of a function type: `()`, `(x: T)`, `(x?)`, `(a, b)`, `(...xs)`; `(T)` is a type. */
function onlyParameters(t: string): boolean {
  t = stripTypeComments(t).trim(); if (!t.startsWith("(") || closesAt(t, 0) !== t.length - 1) return false;
  t = t.slice(1, -1).trim(); if (!t || t.startsWith("...")) return true;
  const end = /^[{[]/.test(t) ? closesAt(t, 0) : undefined, rest = end !== undefined ? t.slice(end + 1) : t.replace(/^[\p{L}\p{N}_$]+/u, "");
  return rest.length < t.length && /^\s*[:?,]/.test(rest);
}
/** Whether the type that started at `start` goes on after the line break at the cursor. */
function goesOn(c: Cursor, start: number): boolean {
  const last = stripTypeComments(c.src.slice(start, c.i)).trimEnd().at(-1);
  if (last === undefined || last === "|" || last === "&") return last !== undefined;
  const at = c.i; c.ws(); const next = c.peek(); c.i = at;
  return next === "|" || next === "&";
}
/** (2026-12-14, after review) A type's text without its comments, its lines kept (scan.rs `strip_type_comments`): a
 *  quote in a comment (`history's`) read as a string by a later pass over the text swallowed the rest of the line. */
export function stripTypeComments(s: string): string {
  let out = ""; let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (ch === '"' || ch === "'" || ch === "`") {
      out += ch; i++;
      while (i < s.length && s[i] !== ch && s[i] !== "\n") { if (s[i] === "\\" && i + 1 < s.length) { out += s[i]; i++; } out += s[i]; i++; }
      if (i < s.length && s[i] === ch) { out += ch; i++; }
      continue;
    }
    if (ch === "/" && s[i + 1] === "/") { while (i < s.length && s[i] !== "\n") i++; continue; }
    if (ch === "/" && s[i + 1] === "*") { i += 2; while (i < s.length && !(s[i] === "*" && s[i + 1] === "/")) { if (s[i] === "\n") out += "\n"; i++; } i = Math.min(i + 2, s.length); continue; }
    out += ch; i++;
  }
  return out;
}
/** `x: T key k = …` (ST-4): the type ends where the key begins (found by the type layer: the key was read as type text). */
function splitKey(type: string | undefined): { type?: string; key?: string } { const m = type ? /^([\s\S]*?)\s+key\s+([A-Za-z_$][\w$]*)$/.exec(type) : null; return m ? { type: m[1], key: m[2] } : { type }; }
function optType(c: Cursor, braceStops = false): string | undefined { c.ws(false); if (c.peek() === ":" && c.peek(1) !== "=") { c.i++; c.ws(); return parseType(c, braceStops, !braceStops); } return undefined; }

/** R-f: `A | B` — error class names. `Error` (or TS's `unknown`/`any`) is every failure: undefined. */
function parseClasses(c: Cursor): string[] | undefined {
  const out: string[] = [];
  for (;;) { c.ws(); out.push(c.ident() ?? c.fail("error class")); c.ws(false); if (c.peek() === "|" && c.peek(1) !== "|") { c.i++; continue; } break; }
  return out.some(n => n === "Error" || n === "unknown" || n === "any") ? undefined : out;
}

const KEYWORDS = new Set(["source", "effect", "component", "ref", "await", "latest", "loading", "errored", "deferred", "action", "guess", "refresh", "affects", "if", "else", "pre", "peek", "fn", "let", "for", "in", "true", "false", "undefined", "null", "provide", "context", "use", "import", "export", "pure", "return", "type", "interface", "try", "catch", "finally", "throw", "portal"]);

export function parseProgram(src: string): Program {
  const c = new Cursor(src);
  const decls: Decl[] = [];
  c.ws();
  while (!c.eof() && looksLikeDecl(c)) { decls.push(...parseDecls1(c)); c.ws(); c.eat(";"); c.ws(); }
  viewAt = c.i;
  const view = parseMarkup(c, null);
  c.ws();
  if (!c.eof()) c.fail("expected a declaration or markup");
  appliedValues(decls, view, new Map(), new Set());
  // 07 §5b: `x = e` in an arrow names a step of it. Where the module has a `source x`, or imports an `x`, it was meant as a write
  const meant = () => { const s = c.steps.find(([n]) => c.sources.has(n) || c.imported.has(n)); if (s) assignment(c, s[1]); };
  const dflt = decls.filter(d => d.k === "component" && d.isDefault);
  if (dflt.length > 1) c.fail("two default components: a module has one entry");
  meant();
  if (view.length === 0 && dflt.length) return { decls, view: [{ k: "el", tag: (dflt[0] as { name: string }).name, attrs: [], children: [], line: dflt[0].line }] };   // MO-1c: the mounted view is the default component, applied
  return { decls, view, legacyView: view.length > 0 };
}

/** MO-8: a declaration file (`api.d.rx`) for a JS module — what each export is, in rows: `export pure fn f(a) rejects(A | B)`,
 *  `export fn g(a)` (io: dirty is the default, R-io-4), `export error NotFound` (a JS class that is an error class), `export type T`. */
/** MO-11t (2026-12-14): `controls(open by onOpenChange default defaultOpen)` — a prop that, given, the component no longer
 *  changes itself (its change goes to `by`'s callback), and the prop it reads once instead, as it mounts. */
export type Controlled = { value: string; by: string; default?: string };
export type JsDecl =
  | { kind: "fn"; name: string; pure: boolean; trusted?: boolean; overlay?: boolean; params: string[]; draftArgs?: number[]; rejects?: string[]; line: number; side?: "server" | "client"; ptypes?: (string | undefined)[]; ret?: string; refs?: boolean[]; shape?: Shape; instantiates?: boolean; uses?: string[]; provides?: string[]; tparams?: string; forwards?: boolean; joins?: string; nests?: { kids: string; inside: string }; held?: [string, boolean, string[]][]; cbs?: ([boolean, string[]] | null)[]; keys?: ([boolean, string[]] | null)[]; keyed?: ([boolean, string[]] | null)[]; opts?: boolean[]; renders?: boolean; rendersRoot?: boolean; carries?: string[]; sigs?: boolean[]; carrier?: boolean; under?: { parent: string; inside: string }; drafts?: [number, number[]][]; partDrafts?: Record<string, [number, number[]][]>; methods?: string[]; cleanup?: boolean; keeps?: number[]; relays?: [number, number, number][]; updates?: string[] }   // updates: AC-4b   // relays: O-4b, [r, p, a]: it calls parameter r with parameter a at position p   // methods: E-10 (RFC 14, bounded)   // drafts, partDrafts: MO-10i   // opts: MO-8e, parameters a caller may leave out; renders: MO-11l   // side: 12 SF-5; types: text, for TY (types/), `ref` taken out; MO-10: refs (ref parameters), shape (what its result is), instantiates (written, or inferred from a ref)
  | { kind: "error"; name: string; line: number; fields?: string[]; ftypes?: (string | undefined)[] }   // fields: SV-5a, what of an instance is sent (`export error HttpError(status, code?)`; `code?`: it may be absent)
  | { kind: "type"; name: string; line: number; text?: string }
  | { kind: "from"; name: string; of: string; path?: string; exported: boolean; line: number }   // a name a TypeScript file imports, or (exported) exports under another or from another file: `of` there, in the file `path` ("": one that is not read; none: its own) — `tsTypes`
  | { kind: "comp"; name: string; line: number; props: JsProp[]; fails: string[]; content?: ContentShape; uses?: string[]; provides?: string[]; outlet?: boolean; controls?: Controlled[] }   // outlet: MO-11p   // MO-11a: a Solid component
  | { kind: "context"; name: string; line: number }
  | { kind: "value"; name: string; line: number; type?: string };   // MO-8g: a value the module exports (`export const pageSearch: Schema`)   // MO-12a: a JS context (Solid's createContext), named by uses(…) and provides(…)
/** MO-11a: a declared JS component's prop — its TypeScript type, what the component discharges for it, and whether it takes a
 *  component value (MO-11c: its type is `Component`). */
export type JsProp = { name: string; optional: boolean; type?: string; catches?: string[] | "*"; component: boolean; render?: boolean; callback?: boolean; pure?: boolean; carried?: boolean };   // carried: MO-11o, it renders the components its value carries   // render: MO-11k, a function giving a View; callback: MO-10g, any other function
/** `import type { Card, Item } from "./api"`, the word `import` read. Only types can be imported here, so `type` may be left out. */
function typeImport(c: Cursor, line: number): JsDecl[] {
  const fromJs = "a declaration file imports only the types another one declares: `import type { Card } from \"./api\"`";
  c.ws(); if (c.keyword("type")) c.ws();
  if (!c.eat("{")) c.fail(fromJs);
  c.ws(); const names: string[] = [];
  while (!c.startsWith("}")) {
    names.push(c.ident() ?? c.fail("a type's name")); c.ws();
    if (c.keyword("as")) c.fail("a declaration file imports a type under its own name, without `as`");
    if (!c.eat(",")) break; c.ws();
  }
  c.expect("}"); c.ws(); if (!c.keyword("from")) c.fail(fromJs); c.ws();
  const path = /^(["'])((?:(?!\1)[^\n])*)\1/.exec(c.src.slice(c.i)) ?? c.fail("module path"), from = path[2];
  if (!from.startsWith(".") || from.endsWith(".rx")) c.fail("a declaration file imports types from a JavaScript module's declaration in this project (`\"./api\"`); write any other type here, `export type Card = { … }`");
  c.i += path[0].length; c.ws(false); c.eat(";");
  return names.map(name => ({ kind: "from", name, of: name, path: from, exported: false, line }));
}
export function parseDeclarations(src: string): JsDecl[] {
  const c = new Cursor(src); const out: JsDecl[] = []; const outdated: [number, string, string][] = [];
  for (;;) {
    c.ws();
    if (c.eof()) {   // AC-4b: what a command changes is a question this file declares, above or below it
      for (const [at, name, of] of outdated) {
        if (!out.some(x => x.kind === "fn" && x.name === of && x.pure)) { c.i = at; c.fail(`updates(${of}) on fn ${name}: expected a \`pure fn\` this file declares (AC-4b)`); }
      }
      return out;
    }
    const line = c.line;
    if (c.keyword("import")) { out.push(...typeImport(c, line)); continue; }   // MO-8 (2026-12-21): `import type { Card } from "./api"`, the types another declaration file declares
    if (!c.keyword("export")) c.fail("a declaration file declares exports: `export pure fn …`, `export fn …`, `export component …`, `export error …`, `export type …`");
    c.ws();
    if (c.startsWith("type") || c.startsWith("interface")) { const t0 = c.i;
      const alias = c.keyword("type"); if (!alias) c.keyword("interface");
      c.ws(); const name = c.ident() ?? c.fail("type name"); c.ws();
      const generic = typeParams(c); c.ws();
      const bare = alias && !generic && !c.startsWith("=") && !c.startsWith("{"); let body = c.i;
      if (c.eat("=")) { body = c.i; c.ws(); parseType(c, false, true); } else if (c.startsWith("{")) { let depth = 0; do { if (c.peek() === "{") depth++; if (c.peek() === "}") depth--; c.i++; } while (!c.eof() && depth); } if (draftMarks(c.src.slice(t0, c.i))) c.fail(`\`draft\` in type ${name}: a type alias or interface does not carry it — the fn using the type would lose the draft; write the callback's function type in the fn's own declaration (MO-10i)`); strayCleanup(c, stripTypeComments(c.src.slice(body, c.i)).trim()); out.push({ kind: "type", name, line, text: bare ? "type " + name : stripTypeComments(c.src.slice(t0, c.i)) });
      continue;
    }
    if (c.keyword("error")) {
      c.ws(); const name = c.ident() ?? c.fail("error class name"); c.ws(false);
      let fields: string[] | undefined, ftypes: (string | undefined)[] | undefined;   // SV-5a: `(status, code: string)`, the fields of an instance sent to the client; none, name and message only
      if (c.eat("(")) { const t0 = c.i; let depth = 1; while (!c.eof() && depth) { const ch = c.peek(); if ("([{<".includes(ch)) depth++; else if (")]}>".includes(ch)) depth--; c.i++; } const each = splitTop(c.src.slice(t0, c.i - 1), ",").map(f => { const [n, ...t] = f.split(":"); return [n.replace(/\s+/g, ""), t.join(":").trim() || undefined] as const; }).filter(([f]) => f && f !== "?"); fields = each.map(f => f[0]); ftypes = each.map(f => f[1]); }   // an optional field keeps its `?` (`code?`): an instance may come without it
      out.push({ kind: "error", name, line, ...(fields?.length ? { fields, ftypes } : {}) }); continue;
    }
    if (c.keyword("const")) { c.ws(); const name = c.ident() ?? c.fail("const name"); c.ws(false); const type = c.eat(":") ? (c.ws(), parseType(c, false, true)) : undefined; if (type) contractType(c, type); out.push({ kind: "value", name, line, ...(type ? { type } : {}) }); continue; }   // MO-8g
    if (c.keyword("context")) { c.ws(); const name = c.ident() ?? c.fail("context name"); out.push({ kind: "context", name, line }); continue; }   // MO-12a
    if (c.keyword("component")) { out.push(parseJsComponent(c, line)); continue; }
    const side = c.keyword("server") ? "server" as const : c.keyword("client") ? "client" as const : undefined; c.ws();   // 12 SF-5: runs on one side only
    const pure = c.keyword("pure"); c.ws();
    if (!c.keyword("fn")) {
      const at = c.i, name = c.ident(); c.ws(); const value = name && c.startsWith(":"); c.i = at;
      c.fail(value ? `a value the module exports is declared \`export const ${name}: …\`` : "fn");
    }
    c.ws(); const name = c.ident() ?? c.fail("fn name"); c.ws(); const tparams = typeParams(c); c.ws(); c.expect("("); c.ws();   // MO-8d: `fn f<const S extends string>(…)`, TypeScript's, for TY
    const params: string[] = []; const ptypes: (string | undefined)[] = []; const refs: boolean[] = []; const sigs: boolean[] = [];
    const opts: boolean[] = [];
    const draftArgs: number[] = [];   // MO-10i (2026-11-22): `draft list: T[]` — a parameter the fn changes in place, now, and does not keep: a draft is given to it as it is
    let overlay = false;
    while (!c.startsWith(")")) {
      // A terminal ellipsis leaves the remaining arguments to TypeScript.
      // A named rest parameter (...items) still declares a JS signature.
      if (/^\.\.\.\s*\)/.test(c.src.slice(c.i))) {
        if (tparams || params.some(p => p.startsWith("..."))) c.fail("an overlay takes its generics and rest parameter from TypeScript");
        overlay = true; c.i += 3; c.ws(); break;
      }
      const r = c.keyword("ref"); if (r) c.ws(); refs.push(r); const sv = c.i; let g = !r && c.keyword("signal"); if (g) { c.ws(); if (!/^[A-Za-z_$]/.test(c.peek())) { c.i = sv; g = false; } } sigs.push(g);
      { const sd = c.i; if (!r && !g && c.keyword("draft")) { c.ws(); if (/^[A-Za-z_$]/.test(c.peek())) draftArgs.push(refs.length - 1); else c.i = sd; } }   /* a parameter named draft stays a name */   /* MO-10h: a `signal` parameter takes a Solid signal, made of the value passed (a parameter named signal stays a name) */ const rest = !r && !g && c.eat("...");   /* MO-8h: a rest parameter, `...items: T[]` */ params.push((rest ? "..." : "") + (c.ident() ?? c.fail("param"))); c.ws(false); opts.push(c.eat("?")); c.ws(false); ptypes.push(c.peek() === ":" ? (c.i++, c.ws(), parseType(c, false, true)) : undefined); c.ws(); if (!c.eat(",")) break; c.ws(); }   // MO-10a: a ref parameter takes an accessor
    c.expect(")");
    if (pure && draftArgs.length) c.fail(`${name}: a fn that changes what it is given (\`draft ${params[draftArgs[0]]}\`) is not \`pure\` (MO-10i)`);
    const save = c.i; c.ws(false); let cleanup = false; let ret: string | undefined; let shape: Shape | undefined; let held: [string, boolean, string[]][] | undefined;
    if (c.peek() === ":" ) { c.i++; c.ws(); const line0 = c.src.slice(c.i).split("\n")[0]; const t = codeOf(line0); const r = /\brejects\(|\binstantiates\b|\buses\(|\bprovides\(|\bnests\(|\brenders\b|\bcarries\b|\bunder\(|\btrusted\b|\bforwards\b|\bjoins\(|\bmethods\(|\bcleanup\(|\bkeeps\(|\brelays\(|\bupdates\(/.exec(masked(t));   /* row words only at the row's top level: not in a string literal or inside brackets (`: "trusted"`, `: { trusted: boolean }`) */ if (/(^|[:,\[{]\s*)holds\b/.test(r ? t.slice(0, r.index) : t)) c.fail("`holds` on a field is now `pending`, the row `.rx` reads it with (MO-8i)"); const fr = fieldRows((r ? t.slice(0, r.index) : t).trim()); const raw = fr.text; held = fr.held; if (typeWords(raw).some(w => w.name === "pending" || w.name === "fails")) c.fail("`pending` and `fails(…)` are written on a field of a result that is a record, `{ data: pending fails(Error) T }` (MO-10f): the read of that field is what holds or fails. A tuple's part that holds is an accessor, `ref T`; a result that may be absent, or one inside another type, has no field the checker could follow"); const setup = /^setup\s+/.test(raw);
      const release = releaseType(raw); cleanup = release !== undefined || /^cleanup\s/.test(raw);
      const result = setup ? raw.slice(5).trim() : release ?? raw;
      if (cleanup && (pure || release === undefined)) c.fail("cleanup requires an io function returning () => void (EF-5a)");
      if (setup && (!pure || partOf(result) !== "fn")) c.fail("setup requires a pure declaration returning a function");
      if (result) contractType(c, result, true);
      shape = setup ? "setup" : result ? shapeOf(result) : undefined;
      ret = result.replace(/\bref\s+/g, "") || undefined; c.i += r ? r.index : line0.length; } else c.i = save;   // MO-10b: `ref T` is an accessor, read as T
    c.ws(false); let rejects: string[] | undefined;
    if (c.keyword("rejects")) { c.ws(); c.expect("("); rejects = parseClasses(c) ?? ["Error"]; c.ws(); c.expect(")"); }
    let trusted = false, written = false; let uses: string[] | undefined; let provides: string[] | undefined; let nests: { kids: string; inside: string } | undefined; let renders = false; let forwards = false; let joins: string | undefined; let rendersRoot = false; const carries: string[] = []; let carrier = false; let under: { parent: string; inside: string } | undefined; const methods: string[] = []; const keeps: number[] = []; const relays: [number, number, number][] = []; const updates: string[] = [];
    for (;;) {                                                                             // MO-12b: `instantiates`, `uses(…)`, `provides(…)`, in any order
      c.ws(false);
      if (c.keyword("instantiates")) { written = true; continue; }
      if (c.keyword("trusted")) { trusted = true; continue; }   // MO-8j: a row taken on trust where nothing verifies it (rx-tsc --strict, TY-7)
      if (c.keyword("forwards")) { forwards = true; continue; }
      if (c.keyword("keeps")) {
        c.ws(false); c.expect("(");
        for (;;) {
          c.ws();
          const arg = c.ident() ?? c.fail("keeps(name, …): a parameter kept beyond the call");
          const i = params.indexOf(arg);
          if (i < 0) c.fail(`keeps(${arg}): expected a named parameter of ${name} (O-4a)`);
          if (keeps.includes(i)) c.fail(`keeps(${arg}): repeated parameter of ${name} (O-4a)`);
          keeps.push(i);
          c.ws(); if (!c.eat(",")) break;
        }
        c.expect(")"); continue;
      }
      if (c.keyword("updates")) {   // AC-4b: `updates(fetchPerson)`, after a call what those functions answered may be out of date
        c.ws(false); c.expect("(");
        for (;;) {
          c.ws(); const at = c.i, of = c.ident() ?? c.fail("updates(name, …): a function whose answer it changes");
          if (pure) c.fail(`updates(${of}): fn ${name} is \`pure\`, so a call of it changes nothing (AC-4b)`);
          if (updates.includes(of)) c.fail(`updates(${of}): repeated (AC-4b)`);
          updates.push(of); outdated.push([at, name, of]);
          c.ws(); if (!c.eat(",")) break;
        }
        c.expect(")"); continue;
      }
      if (c.keyword("relays")) {   // O-4b: `relays(send(read))`, it calls its parameter `send` with its parameter `read` (`_` skips a position)
        c.ws(false); c.expect("(");
        for (;;) {
          c.ws();
          const recv = c.ident() ?? c.fail("relays(receiver(argument, …), …): a parameter it calls");
          const r = params.indexOf(recv);
          if (r < 0) c.fail(`relays(${recv}(…)): expected a named parameter of ${name} (O-4b)`);
          c.ws(); c.expect("(");
          let pos = 0, named = false;
          for (;;) {
            c.ws();
            if (c.eat(")")) break;
            const arg = c.ident() ?? c.fail("relays(receiver(argument, …)): a parameter, or `_`");
            if (arg !== "_") {
              const a = params.indexOf(arg);
              if (a < 0) c.fail(`relays(${recv}(${arg})): expected a named parameter of ${name} (O-4b)`);
              if (a === r) c.fail(`relays(${recv}(${arg})): a parameter relayed to itself (O-4b)`);
              if (relays.some(([x, y, z]) => x === r && y === pos && z === a)) c.fail(`relays(${recv}(${arg})): repeated (O-4b)`);
              relays.push([r, pos, a]); named = true;
            }
            pos++;
            c.ws(); if (!c.eat(",")) { c.ws(); c.expect(")"); break; }
          }
          if (!named) c.fail(`relays(${recv}()): name the parameter it is called with (O-4b)`);
          c.ws(); if (!c.eat(",")) break;
        }
        c.expect(")"); continue;
      }
      if (c.keyword("methods")) { c.ws(false); c.expect("("); for (;;) { c.ws(); methods.push(c.ident() ?? c.fail("methods(name, …): the methods of the instance it makes")); c.ws(); if (!c.eat(",")) break; } c.expect(")"); continue; }   // E-10 (RFC 14, bounded): the methods of its instance that make a value once   // MO-11g: inside a factory's arguments, it hands the components it is given on to the factory
      if (c.keyword("joins")) { c.ws(false); c.expect("("); c.ws(); joins = c.ident() ?? c.fail("joins(path): the field of a nested record whose literal paths join with its parents'"); c.ws(); c.expect(")"); continue; }   // MO-11i: the projection joins this field's paths
      // MO-11r: one placement vocabulary — `renders` (here), `renders(root, ctx…)`, `renders(later)`; `nests(…)` for the tree
      if (c.keyword("carries")) c.fail("`carries` is now `renders(later)`: the components travel in the result and a JS component's prop declared `renders` renders them (MO-11r)");
      if (c.keyword("under")) c.fail("`under(parent in component)` is now `nests(component under parent)`, beside `renders(later)` (MO-11r)");
      if (c.keyword("renders")) { c.ws(false);
        if (c.peek() !== "(") { renders = true; continue; }   // MO-11l: here, where its result is bound
        c.i++; c.ws();
        if (c.keyword("later")) { c.ws(); c.expect(")"); carrier = true; continue; }   // MO-11o: the components travel in its result
        if (!c.keyword("root")) c.fail("renders(root, …) or renders(later): where the library renders the components it is given (MO-11r)");
        renders = true; c.ws(); while (c.eat(",")) { c.ws(); carries.push(c.ident() ?? c.fail("renders(root, ctx): a context the library carries into its root")); c.ws(); } c.expect(")"); rendersRoot = true; if (carries.length) uses = [...(uses ?? []), ...carries];   /* MO-11n: what it carries, it reads where it is called */
        continue; }   // MO-11n: renders(root)                                 // MO-11l: renders the components in its arguments where its result is bound
      if (c.keyword("uses")) { c.ws(false); for (const [n, unless] of contextUses(c)) { if (unless !== undefined && !params.some((q, i) => q === unless.split(".")[0] && (opts[i] || unless.includes(".")))) c.fail(`uses(${n} unless ${unless}) on fn ${name}: \`unless\` names one of the fn's optional parameters, or a field of one of its parameters (MO-12e)`); uses = [...(uses ?? []), unless === undefined ? n : n + UNLESS + unless]; } continue; }   // MO-12e: `uses(ctx unless p)`
      if (c.keyword("provides")) { c.ws(false); provides = [...(provides ?? []), ...contextNames(c)]; continue; }
      if (c.keyword("nests")) { c.ws(false); c.expect("("); c.ws(); const first = c.ident() ?? c.fail("nests(children in component) or nests(component under parent): a field of the record (MO-11r)"); c.ws();
        if (c.keyword("in")) { c.ws(); const inside = c.ident() ?? c.fail("nests(children in component): the field that holds the component"); c.ws(); c.expect(")"); nests = { kids: first, inside }; continue; }   // MO-11i: a children field
        if (c.keyword("under")) { c.ws(); const parent = c.ident() ?? c.fail("nests(component under parent): the field that names the parent value"); c.ws(); c.expect(")"); under = { parent, inside: first }; continue; }   // MO-11p: a parent link
        c.fail("nests(children in component) or nests(component under parent) (MO-11r)"); }
      break;
    }
    const instantiates = written || shape === "setup" || refs.some(x => x) || sigs.some(x => x) || carrier || shapeHasRef(shape) || shape === "comp" || !!uses || !!held || renders || !!draftParts(ret);   // MO-10i (2026-11-22): a result with a function part that hands out drafts is state the call made   // MO-10a: inferred from a ref on either side; MO-11f: a component handed back; MO-12b: a context read needs the caller's owner
    if (nests && shape !== "comp") c.fail(`nests(…) on fn ${name}: only a fn that hands back a Component renders what it is given (MO-11i)`);
    if (joins && !nests) c.fail(`joins(${joins}) on fn ${name}: it joins paths through the tree nests(children in component) describes: add that (MO-11i)`);
    if (under && !carrier) c.fail(`nests(${under.inside} under ${under.parent}) on fn ${name}: it places what the result carries, which is rendered later — add renders(later) (MO-11r)`);
    if (provides && shape !== "comp") c.fail(`provides(…) on fn ${name}: only a fn that hands back a Component provides a context, to what it renders (MO-12c)`);
    // MO-10i: callbacks whose parameters are a library's drafts (`(update: (draft state: T) => void) => void`), by position;
    // the word is the .d.rx's, not TypeScript's
    const drafts = ptypes.flatMap((t, i) => { const ds = draftParams(t); return ds.length ? [[i, ds] as [number, number[]]] : []; });
    const partDrafts = draftParts(ret);
    // MO-10i (2026-12-13): fail closed — a `draft` neither reader takes (a whole-result union, optional or intersection, a
    // nested callback, a parameter's record field) would be stripped and lost
    { const marks = [...ptypes, ret].reduce((n, t) => n + draftMarks(t), 0), read = [...drafts, ...Object.values(partDrafts ?? {}).flat()].reduce((n, [, ds]) => n + ds.length, 0);
      if (marks !== read) c.fail(`\`draft\` on fn ${name}: it is read only on a parameter of a callback the fn takes (\`update: (draft s: T) => void\`), or of one a function part of its result takes (a tuple element or record field: \`[T, (u: (draft s: T) => void) => void]\`) — written elsewhere (a whole-result union, optional or intersection, a type alias, a nested callback) the draft would be lost: write the result's tuple or record itself (MO-10i)`); }
    for (const t of [...ptypes, ret]) if (misplaced(t, "tracked")) c.fail(`\`tracked\` on fn ${name}: it goes before a function type, one the library calls inside a computation (MO-10j)`);
    for (const t of [...ptypes, ret]) if (misplaced(t, "handler")) c.fail(`\`handler\` on fn ${name}: it goes before a function type, one the library calls later, outside any computation (MO-10g)`);
    for (const t of ptypes) if (t) contractType(c, t);
    const cbs = marked(ptypes, "handler");   // MO-10g: before the word is taken out — only a function type marked `handler` is a callback
    const keys = marked(ptypes, "key"), keyed = marked(ptypes, "keyed");   // MO-10l
    if (keyed && !keys) c.fail(`\`keyed\` on fn ${name}: work cached under a key needs a parameter or field marked \`key\` (MO-10l)`);
    const bare = (t: string | undefined) => t === undefined ? t : withoutWords(t, [...CONTRACT_WORDS, "draft"]);
    for (let i = 0; i < ptypes.length; i++) ptypes[i] = bare(ptypes[i]); ret = bare(ret);
    out.push({ kind: "fn", name, pure, ...(trusted && { trusted }), params, rejects, line, ptypes, ret, ...(overlay && { overlay }), ...(draftArgs.length ? { draftArgs } : {}), ...(drafts.length ? { drafts } : {}), ...(partDrafts ? { partDrafts } : {}), ...(side ? { side } : {}), ...(instantiates ? { refs, shape: shape ?? "value", instantiates } : {}), ...(uses ? { uses } : {}), ...(provides ? { provides } : {}), ...(tparams ? { tparams } : {}), ...(nests ? { nests } : {}), ...(joins ? { joins } : {}), ...(forwards ? { forwards } : {}), ...(held ? { held } : {}), ...(cbs ? { cbs } : {}), ...(keys ? { keys } : {}), ...(keyed ? { keyed } : {}), ...(opts.some(Boolean) ? { opts } : {}), ...(renders ? { renders } : {}), ...(rendersRoot ? { rendersRoot } : {}), ...(carries.length ? { carries } : {}), ...(sigs.some(Boolean) ? { sigs } : {}), ...(carrier ? { carrier } : {}), ...(under ? { under } : {}), ...(methods.length ? { methods } : {}), ...(cleanup && { cleanup }), ...(keeps.length ? { keeps } : {}), ...(relays.length ? { relays } : {}), ...(updates.length ? { updates } : {}) });
  }
}
/** `t` with every character inside a string literal, or inside brackets (`()`, `[]`, `{}`, `<>`), replaced by `_`: the
 *  same offsets, with only the row's top level left to search for row words. The crate's `masked`, step for step. */
function masked(t: string): string {
  const out = t.split(""); let q = "", depth = 0;
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) { out[i] = "_"; if (ch === "\\" && i + 1 < t.length) { out[i + 1] = "_"; i++; } else if (ch === q) q = ""; continue; }
    if (ch === '"' || ch === "'" || ch === "`") { q = ch; out[i] = "_"; continue; }
    if ("([{<".includes(ch)) { if (depth > 0) out[i] = "_"; depth++; continue; }
    if (")]}".includes(ch) || (ch === ">" && t[i - 1] !== "=")) { depth = Math.max(0, depth - 1); if (depth > 0) out[i] = "_"; continue; }
    if (depth > 0) out[i] = "_";
  }
  return out.join("");
}
/** A declaration line without its `// comment` (not a `//` inside a string literal type): words in a comment are not rows. */
function codeOf(line: string): string {
  let q = "";
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (q) { if (ch === "\\") i++; else if (ch === q) q = ""; continue; }
    if (ch === '"' || ch === "'" || ch === "`") { q = ch; continue; }
    if (ch === "/" && line[i + 1] === "/") return line.slice(0, i);
  }
  return line;
}
/** A type text with its comments blank and what its literals hold as `_`, offset for offset. */
function blanked(t: string): string {
  const out = t.split(""), put = (a: number, b: number, c: string) => { for (let k = a; k < b; k++) if (out[k] !== "\n") out[k] = c; };
  for (let i = 0; i < t.length; i++) {
    if (t[i] === '"' || t[i] === "'" || t[i] === "`") { const e = quotedEnd(t, i, []) ?? t.length; put(i + 1, e, "_"); i = e - 1; }
    else if (t.startsWith("//", i) || t.startsWith("/*", i)) { const line = t[i + 1] === "/", e = t.indexOf(line ? "\n" : "*/", i + 2), end = e < 0 ? t.length : line ? e : e + 2; put(i, end, " "); i = end - 1; }
  }
  return out.join("");
}
/** A word RX puts before a type, by where it stands and not by how the text around it reads: `key`, `keyed`, `tracked`,
 *  `handler`, `io`, `ref`, `pending`, `fails(…)`, and `draft` before a callback's parameter. A field, a method, a
 *  parameter or a type of that name is a name, and what a literal or a comment holds is nothing. `end`: where what it marks
 *  starts; `fn`: that is a `(`. The crate reads them in its type tree (ty.rs). */
export type TypeWord = { name: string; at: number; end: number; classes: string[]; fn: boolean };
const TYPE_WORDS = new Set(["cleanup", "io", "draft", "ref", "pending", "fails", "key", "keyed", "tracked", "handler"]);
export const typeWords = (t: string): TypeWord[] => scanType(t).words;
/** The names a type's text may mention as types: not a field's own name, nor what follows a dot. */
export const typeNames = (t: string): string[] => scanType(t).names;
type Scan = { words: TypeWord[]; names: string[] };
const scans = new Map<string, Scan>();   // a program says the same few types over and over
function scanType(t: string): Scan {
  let s = scans.get(t); if (s) return s;
  if (scans.size > 4096) scans.clear();
  scans.set(t, s = scan(t)); return s;
}
function scan(t: string): Scan {
  const m = blanked(t), names: string[] = [], out: TypeWord[] = [], open: string[] = []; let before = "", broke = false;
  for (const x of m.matchAll(/(\s+)|=>|[-+]\?|[\w$\u0080-\uffff]+|["'`]_*|[^]/g)) {
    const w = x[0]; if (x[1] !== undefined) { broke ||= w.includes("\n"); continue; }
    // a member of a record starts after its brace, a separator, or a line break the type does not run across
    const member = open.at(-1) === "{" && (/^[{;,]$/.test(before) || broke && !/^(?:[:|&=?]|=>)$/.test(before) && !TYPE_WORDS.has(before));
    if (!member && before !== "." && /^[A-Za-z_$\u0080-\uffff]/.test(w)) names.push(w);
    if (TYPE_WORDS.has(w) && before !== "." && !(w === "io" && before === ")")) {
      const call = w === "fails" ? /^\([^)]*\)/.exec(m.slice(x.index + w.length))?.[0] : "";
      if (call !== undefined) {
        const gap = /^\s*/.exec(m.slice(x.index + w.length + call.length))![0], end = x.index + w.length + call.length + gap.length, next = m.slice(end);
        const row = w === "pending" || w === "fails";
        if (/^["'`([{<\w$\u0080-\uffff]/.test(next) && !/^(?:extends|is|in|as)(?![\w$])/.test(next) && (gap || row && next[0] !== "<") && (!member || w === "io" && /^[A-Za-z_$]/.test(next)))
          out.push({ name: w, at: x.index, end, classes: call.slice(1, -1).split("|").map(c => c.trim()).filter(Boolean), fn: next[0] === "(" });
      }
    }
    if (/^[([{<]$/.test(w)) open.push(w); else if (/^[)\]}>]$/.test(w)) open.pop();
    before = w; broke = false;
  }
  return { words: out, names };
}
/** `t` without its words of these names. */
export function withoutWords(t: string, names: string[]): string {
  let out = "", last = 0;
  for (const w of typeWords(t)) if (names.includes(w.name)) { out += t.slice(last, w.at); last = w.end; }
  return out + t.slice(last);
}
/** The words that mark the whole of `t`, and what they mark. */
export function leading(t: string): { words: TypeWord[]; rest: string } {
  t = t.trim(); const words: TypeWord[] = []; let at = 0;
  for (const w of typeWords(t)) { if (w.at !== at) break; words.push(w); at = w.end; }
  return { words, rest: t.slice(at) };
}
const says = (t: string, word: string) => leading(t).words.some(w => w.name === word);
/** A record type's member that is a property: its name, its type, and what is written before the `:`. Nothing for a method, a
 *  call signature, an index signature or a computed name. */
export function property(f: string): { name: string; type: string; head: string } | undefined {
  const m = /^((?:[-+]?readonly\s+(?=[\w$"'[]))?(?:([A-Za-z_$\u0080-\uffff][\w$\u0080-\uffff]*|\d+)|("_*|'_*)|\[\s*("_*|'_*)\s*\])\s*\??)\s*:/.exec(blanked(f)); if (!m) return undefined;
  const head = f.slice(0, m[1].length).trimEnd(), quoted = /["']/.exec(head);
  return { name: quoted ? head.slice(quoted.index + 1, quotedEnd(head, quoted.index, [])! - 1) : m[2], type: f.slice(m[0].length).trim(), head };
}
/** A record type's member as a name and its type: a method's as the function type it is, an index signature's or a mapped
 *  type's under "*", as a value's path reads any key. Empty for a call signature, a computed name, a member with no type. */
export function memberOf(f: string): [string, string][] {
  const p = property(f); if (p) return [[p.name, p.type]];
  let t = f.replace(/^[-+]?readonly\s+(?=[\w$"'[])/, "").trim(); const io = /^io\s+(?=[A-Za-z_$])/.exec(t)?.[0] ?? ""; t = t.slice(io.length);
  if (t.startsWith("[")) {
    const end = closesAt(t, 0); if (end === undefined) return [];
    const key = t.slice(1, end).trim(), type = /^\s*(?:[-+]?\?)?\s*:([^]*)$/.exec(t.slice(end + 1));
    return type && (splitTop(key, ":").length === 2 || /^[\w$]+\s+in\s/.test(key)) ? [["*", type[1].trim()]] : [];
  }
  const name = /^([A-Za-z_$][\w$]*|"[^"]*"|'[^']*')\s*\??\s*(?=[<(])/.exec(t); if (!name) return [];
  const sig = t.slice(name[0].length), open = sig.startsWith("<") ? (closesAt(sig, 0) ?? sig.length) + 1 + (/^\s*/.exec(sig.slice((closesAt(sig, 0) ?? 0) + 1))?.[0].length ?? 0) : 0;
  const close = sig[open] === "(" ? closesAt(sig, open) : undefined, ret = close === undefined ? "" : sig.slice(close + 1).trim();
  return ret.startsWith(":") ? [[name[1].replace(/^["']|["']$/g, ""), `${io && "io "}${sig.slice(0, close! + 1)} => ${ret.slice(1).trim()}`]] : [];
}
const isRecord = (t: string) => t.startsWith("{") && closesAt(t, 0) === t.length - 1;
const properties = (t: string) => splitTop(t.slice(1, -1), ",;").flatMap(f => property(f) ?? []);
/** MO-10g, MO-10l, G3/G4: where a fn's parameters carry `word`, by parameter: the whole parameter (`[true, []]`), or fields of
 *  its record members (`Options & { onDone?: handler … }` → `[false, ["onDone"]]`), a union's when every member that may be
 *  given carries it (review P1, 2026-12-14); `keyed`, which asks and does not allow, when any does. Null where none does. */
export function marked(ptypes: (string | undefined)[], word: string): ([boolean, string[]] | null)[] | undefined {
  const out = ptypes.map((t): [boolean, string[]] | null => {
    if (t === undefined) return null;
    if (says(t, word)) return [true, []];
    const union = splitTop(t, "|").length > 1;
    const fs = (union ? [t] : splitTop(t, "&")).flatMap(p => {
      const each = splitTop(p, "|").filter(m => m !== "undefined" && m !== "null").map(m => isRecord(m) ? properties(m).filter(f => says(f.type, word)).map(f => f.name) : []);
      return word === "keyed" ? [...new Set(each.flat())].sort() : (each[0] ?? []).filter(n => each.every(m => m.includes(n)));
    });
    return fs.length ? [false, fs] : null;
  });
  return out.some(Boolean) ? out : undefined;
}
/** The contract words a `.rx` parameter may carry (G2–G4, MO-10m). */
export const CONTRACT_WORDS = ["key", "keyed", "tracked", "handler"];
/** MO-10m (2026-12-13): those a native parameter type carries elsewhere than before the type, or before a field's of a record
 *  in it (a nested record, a function type's parameter, a type argument, a union member): each run's text, for the refusal. */
export function strayWords(t: string): string[] {
  const words = typeWords(t).filter(w => CONTRACT_WORDS.includes(w.name)), runs: [number, number][] = [];
  for (const w of words) { const l = runs.at(-1); if (l && l[1] === w.at) l[1] = w.end; else runs.push([w.at, w.end]); }
  // where a word is read: the offsets at which the type, and each record field's type, begin
  const read = new Set([t.length - t.trimStart().length]);
  if (splitTop(t, "|").length < 2) { let at = 0; for (const p of splitTop(t, "&")) { at = t.indexOf(p, at); if (isRecord(p)) { let f = at + 1; for (const x of splitTop(p.slice(1, -1), ",;")) { f = t.indexOf(x, f); const q = property(x); if (q) read.add(f + x.length - q.type.length); f += x.length; } } at += p.length; } }
  return runs.filter(([a]) => !read.has(a)).map(([a, b]) => t.slice(a, b).trim());
}
/** EF-5a: where `cleanup` is written: whether it goes with a whole answer, `cleanup () => void` or
 *  `(cleanup () => void) | undefined`, and the text around that answer. The crate reads it in its type tree (ty.rs). */
function releases(t: string): { owned: boolean; before: string; after: string }[] {
  const m = blanked(t);
  return typeWords(t).filter(w => w.name === "cleanup").map(w => {
    const type = /^(?:VoidFunction(?![\w$])|\(\s*\)\s*=>\s*void(?![\w$]))/.exec(m.slice(w.end))?.[0];
    let before = m.slice(0, w.at).trimEnd(), after = m.slice(w.end + (type?.length ?? 0)).trimStart(), whole = false;
    for (;;) {
      const none = /(?:^|[^\w$])((?:null|undefined)\s*\|)$/.exec(before);
      if (none) { before = before.slice(0, -none[1].length).trimEnd(); whole ||= type === "VoidFunction"; continue; }
      const or = whole ? /^\|\s*(?:null|undefined)(?![\w$])/.exec(after) : null;
      if (or) { after = after.slice(or[0].length).trimStart(); continue; }
      if (!before.endsWith("(") || !after.startsWith(")")) break;
      before = before.slice(0, -1).trimEnd(); after = after.slice(1).trimStart(); whole = true;
    }
    return { owned: type !== undefined && !/^(?:[|&[]|=>|extends(?![\w$]))/.test(after) && !/[|&]$/.test(before), before, after };
  });
}
/** The answer `cleanup () => void`, also where there may be none, without the word. The crate's `ty_cleanup`. */
export function releaseType(t: string): string | undefined { return releases(t).some(r => r.owned && r.before === "" && r.after === "") ? withoutWords(t, ["cleanup"]) : undefined; }
/** A `cleanup` no call reads: in a promise, a record's field, a list, a parameter, a type argument or an alias. `answer`:
 *  `t` is what a function answers. The crate's `ty_stray_cleanup`. */
export const strayRelease = (t: string, answer: boolean): boolean => releases(t).some(r => !(r.owned && (r.before === "" ? answer : /(?:=>|\)\s*:)$/.test(r.before))));
/** R-g (2026-12-14): a declared JS type's text as TypeScript reads it — without MO-10g/j/l's words and MO-10b's `io`. */
export const plainType = (t: string) => withoutWords(t, [...CONTRACT_WORDS, "io", "cleanup"]);
/** MO-10f: a result's field rows, `{ data: pending fails(Error) T }` — taken out of the type text, by field; the row words
 *  are `.rx`'s own (CN-4a), so a field reads as an `.rx` value with those rows would (MO-8i). */
export function fieldRows(t: string): { text: string; held?: [string, boolean, string[]][] } {
  const held: [string, boolean, string[]][] = [];
  // a record type, field by field, nested records too; each field's rows are kept by its path (`result.data`)
  const walk = (x: string, prefix: string): string => !isRecord(x) ? x : `{ ${splitTop(x.slice(1, -1), ",;").map(f => {
    const p = property(f); if (!p) return f;
    const { words } = leading(p.type), rows = words.slice(0, words.findIndex(w => w.name !== "pending" && w.name !== "fails") >>> 0), path = prefix + p.name;
    if (rows.length) held.push([path, rows.some(w => w.name === "pending"), rows.findLast(w => w.name === "fails")?.classes ?? []]);
    return `${p.head}: ${walk(p.type.slice(rows.at(-1)?.end ?? 0), path + ".")}`;
  }).join("; ")} }`;
  if (!typeWords(t).some(w => w.name === "pending" || w.name === "fails")) return { text: t };   // no rows: the type text is kept as written
  const text = walk(t, "");
  return held.length ? { text, held } : { text: t };
}
/** MO-8d: a declaration's type parameters, `<const S extends string>`, as text (TypeScript's: the checker reads none of it). */
function typeParams(c: Cursor): string | undefined {
  if (c.peek() !== "<") return undefined;
  const t0 = c.i;
  c.i = (closesAt(c.src, t0) ?? c.src.length - 1) + 1;
  return c.src.slice(t0, c.i);
}

/** MO-11: `Component` or `Component<P>`, and nothing that only contains one (`Component[]`). */
function isComponentType(t: string): boolean {
  const alts = splitTop(t, "|"); if (alts.length > 1) return alts.some(a => isComponentType(a));   // MO-11c: `string | Component` (a polymorphic `as`), `Component | undefined`
  const parts = splitTop(t, "&"); if (parts.length > 1) return isComponentType(parts[0]);   // MO-11m: `Component & { paths: … }`, a component with properties
  const m = /^Component\s*/.exec(t); if (!m) return false; const r = t.slice(m[0].length); if (!r) return true; if (r[0] !== "<") return false;
  let depth = 0; for (let i = 0; i < r.length; i++) { if (r[i] === "<") depth++; else if (r[i] === ">" && r[i - 1] !== "=" && --depth === 0) return i === r.length - 1; }
  return false;
}
/** MO-10i: a function type's parameter list (`(a: A, b: B) => R` → `a: A, b: B`), or null. */
function fnParamsText(t: string): string | null {
  const c = new Cursor(t.trim());
  typeParams(c);
  t = c.src.slice(c.i).trimStart(); if (!t.startsWith("(")) return null; let depth = 0;
  // quote-aware (2026-12-13): a `'>'` or `")"` literal type does not close a bracket; `=>` is skipped by typeChars
  for (const i of typeChars(t, 0)) { const ch = t[i]; if ("([{<".includes(ch)) depth++; else if (")]}>".includes(ch)) { if (--depth === 0) return /^\s*=>/.test(t.slice(i + 1)) ? t.slice(1, i) : null; } }
  return null;
}
/** MO-10i: the positions of a function type's parameters written `draft` (`(draft state: T) => void` → [0]). */
function draftParams(t: string | undefined): number[] {
  if (t === undefined) return []; t = ungroup(t);
  // a union (2026-12-13): `((draft s: T) => T | void) | T` drafts where any of its function members does
  const alts = splitTop(t, "|"); if (alts.length > 1) return [...new Set(alts.flatMap(a => draftParams(a)))].sort((a, b) => a - b);
  const ps = fnParamsText(t); if (ps === null) return [];
  return splitTop(ps, ",").flatMap((p, i) => /^draft\s+[A-Za-z_$]/.test(p) ? [i] : []);
}
/** MO-10i: for a function type, its callback parameters' draft positions. */
function draftsOfFn(t: string): [number, number[]][] {
  const ps = fnParamsText(ungroup(t)); if (ps === null) return [];
  return splitTop(ps, ",").flatMap((p, i) => { const c = p.indexOf(":"); const ds = c < 0 ? [] : draftParams(p.slice(c + 1).trim()); return ds.length ? [[i, ds] as [number, number[]]] : []; });
}
/** MO-10i (2026-12-13): a type without the grouping parentheses around it (`((u: U) => void)` → `(u: U) => void`). */
function ungroup(t: string): string {
  t = t.trim();
  while (t.startsWith("(")) {
    let depth = 0, close = -1;
    for (const i of typeChars(t, 0)) { const ch = t[i]; if ("([{<".includes(ch)) depth++; else if (")]}>".includes(ch)) { if (--depth === 0) { close = i; break; } } }
    if (close !== t.length - 1) break; t = t.slice(1, close).trim();
  }
  return t;
}
/** MO-10i (2026-12-13): a tuple element without its label (`set: (u: U) => void`, `set?: …` → the type). */
const unlabel = (x: string) => x.replace(/^(?:\.\.\.)?\s*[A-Za-z_$][\w$]*\s*\??\s*:/, "").trim();
/** MO-10i: a result's function parts that take draft callbacks (`[ref T, (update: (draft s: T) => void) => void]`), by tuple index or field name. */
function draftParts(ret: string | undefined): Record<string, [number, number[]][]> | undefined {
  if (!ret) return undefined; const t = ungroup(ret).replace(/^readonly\s*(?=\[)/, ""); const out: Record<string, [number, number[]][]> = {};
  if (t.startsWith("[") && t.endsWith("]")) splitTop(t.slice(1, -1), ",").forEach((x, i) => { const d = draftsOfFn(unlabel(x)); if (d.length) out[String(i)] = d; });
  else if (isRecord(t)) for (const [k, x] of splitTop(t.slice(1, -1), ",;").flatMap(memberOf)) { const d = draftsOfFn(x); if (d.length) out[k] = d; }
  return Object.keys(out).length ? out : undefined;
}
/** MO-10j, MO-10g: a `tracked` or `handler` that marks no function type: the library calls what it marks, inside a computation
 *  or later, outside any. The words are the .d.rx's, not TypeScript's. */
const misplaced = (t: string | undefined, word: string) => t !== undefined && typeWords(t).some(w => w.name === word && !w.fn);
const draftMarks = (t: string | undefined) => t ? typeWords(t).filter(w => w.name === "draft").length : 0;

/** MO-11a: `component A(props: { href: string; children?: View }) fails(…) shape(…)`. */
function parseJsComponent(c: Cursor, line: number): JsDecl {
  c.ws(); let name = c.ident() ?? c.fail("component name");
  while (c.peek() === ".") { c.i++; name += "." + (c.ident() ?? c.fail("a member component's name: `component Dialog.Root(…)`")); }   // MO-11q
  c.ws(); c.expect("("); c.ws();
  const props: JsProp[] = [];
  if (!c.startsWith(")")) {
    if (c.ident() !== "props") c.fail("a component's props: `(props: { … })`"); c.ws(); c.expect(":"); c.ws(); c.expect("{");
    for (;;) {
      c.ws(); if (c.eat("}")) break;
      const fname = c.ident() ?? c.fail("a prop name"); c.ws(false); const optional = c.eat("?"); c.ws(false);
      let type: string | undefined; let catches: string[] | "*" | undefined;
      if (c.eat(":")) {
        c.ws(false);
        if (c.keyword("catches")) { c.ws(false); c.expect("("); c.ws(); if (c.eat("*")) catches = "*"; else catches = parseClasses(c) ?? "*"; c.ws(); c.expect(")"); c.ws(false); }
        const t0 = c.i; let depth = 0;
        while (!c.eof()) {
          const ch = c.peek(); if (depth === 0 && (ch === ";" || ch === "," || ch === "}" || ch === "\n" || c.startsWith("//"))) break;
          if (ch === '"' || ch === "'" || ch === "`") { c.i++; while (!c.eof() && c.peek() !== ch) { if (c.peek() === "\\") c.i++; c.i++; } c.i++; continue; }   // a string literal type
          if ("([{<".includes(ch)) depth++; else if (")]}".includes(ch) || (ch === ">" && c.src[c.i - 1] !== "=")) depth--; c.i++;
        }
        type = c.src.slice(t0, c.i).trim() || undefined;
      }
      let carried = false; if (type && /^renders\s+/.test(type)) { carried = true; type = type.replace(/^renders\s+/, "") || undefined; }   // MO-11o: `router: renders any`
      let tracked = false; if (type && /^tracked\s+/.test(type)) { tracked = true; type = type.replace(/^tracked\s+/, "") || undefined; if (!type?.startsWith("(") || partOf(type) !== "fn") c.fail(`\`tracked\` on prop ${fname}: it goes before a function type, one the library calls inside a computation (MO-10j)`); }
      let handler = false; if (type && /^handler\s+/.test(type)) { handler = true; type = type.replace(/^handler\s+/, "") || undefined; if (!type?.startsWith("(") || partOf(type) !== "fn") c.fail(`\`handler\` on prop ${fname}: it goes before a function type, one the library calls later, outside any computation (MO-10g)`); }
      props.push({ name: fname, optional, ...(carried ? { carried } : {}), ...(type ? { type } : {}), ...(catches ? { catches } : {}), component: !!type && isComponentType(type), ...(type && /=>\s*View\s*$/.test(type) ? { render: true } : type && handler && !tracked && !isComponentType(type) && partOf(type) === "fn" ? { callback: true } : type && !isComponentType(type) && partOf(type) === "fn" ? { pure: true } : {}) });   // pure: MO-10g, a function type without `handler`: the declaration decides, whatever the prop's name
      c.ws(false); if (!c.eat(";") && !c.eat(",") && c.peek() !== "\n") { c.ws(); c.expect("}"); break; }   // a newline separates fields too, as in TypeScript
    }
    c.ws();
  }
  c.expect(")");
  for (const prop of props) if (prop.type) contractType(c, prop.type);
  let fails: string[] = []; let content: ContentShape | undefined; let uses: string[] | undefined; let provides: string[] | undefined; let outlet = false; const controls: Controlled[] = [];
  for (;;) {
    c.ws(false);
    if (c.keyword("controls")) {   // MO-11t: `controls(value by onChange default defaultValue, …)`
      c.ws(false); c.expect("(");
      for (;;) {
        c.ws(); if (c.eat(")")) break;
        const value = (c.ident() ?? c.fail("a prop name")); c.ws();
        if (!c.keyword("by")) c.fail("controls(…): write `<prop> by <its change callback>`, e.g. `controls(open by onOpenChange)` (MO-11t)");
        c.ws(); const by = (c.ident() ?? c.fail("the prop its change goes to")); c.ws();
        let dflt: string | undefined; if (c.keyword("default")) { c.ws(); dflt = (c.ident() ?? c.fail("the prop read once instead")); }
        controls.push({ value, by, ...(dflt !== undefined ? { default: dflt } : {}) }); c.ws(); c.eat(",");
      }
      continue;
    }
    if (c.keyword("outlet")) { outlet = true; continue; }   // MO-11p
    if (c.keyword("trusted")) continue;   // MO-8j: a row taken on trust where nothing verifies it: it renders, where it is written, what nests under its component
    if (c.keyword("fails")) { c.ws(false); c.expect("("); fails = parseClasses(c) ?? ["Error"]; c.ws(); c.expect(")"); continue; }
    if (c.keyword("uses")) { c.ws(false); uses = [...(uses ?? []), ...contextNames(c)]; continue; }          // MO-12b
    if (c.keyword("provides")) { c.ws(false); provides = [...(provides ?? []), ...contextNames(c)]; continue; }   // MO-12c
    if (c.keyword("shape")) { c.ws(false); c.expect("("); const t0 = c.i; while (!c.eof() && c.peek() !== ")") c.i++; const t = c.src.slice(t0, c.i); c.expect(")"); try { content = contentShapeOf(t); } catch (e) { c.fail((e as Error).message); } continue; }
    break;
  }
  return { kind: "comp", name, line, props, fails, ...(content ? { content } : {}), ...(uses ? { uses } : {}), ...(provides ? { provides } : {}), ...(outlet ? { outlet } : {}), ...(controls.length ? { controls } : {}) };
}
/** MO-12e: a conditional context need, `<context key> unless <parameter name>`: the call reads the context only when it
 *  leaves that optional parameter out. One string, so it travels where a need does (signatures, re-exports, installed
 *  packages); `needParts` splits it where a call is checked. */
export const UNLESS = " unless ";
export const needParts = (k: string): [string, string | undefined] => { const i = k.indexOf(UNLESS); return i < 0 ? [k, undefined] : [k.slice(0, i), k.slice(i + UNLESS.length)]; };
/** Applies a context-key map to a need's key, keeping its `unless` (MO-12e). */
export const mapNeed = (k: string, map: (k: string) => string): string => { const [key, p] = needParts(k); return p === undefined ? map(key) : map(key) + UNLESS + p; };
/** `uses(a, b unless p)` on a fn (MO-12b, MO-12e). */
function contextUses(c: Cursor): [string, string | undefined][] {
  c.expect("("); const out: [string, string | undefined][] = [];
  for (;;) { c.ws(); if (c.eat(")")) return out; const n = c.ident() ?? c.fail("a context name"); c.ws(); let unless = c.keyword("unless") ? (c.ws(), c.ident() ?? c.fail("uses(ctx unless p): an optional parameter's name")) : undefined; while (unless !== undefined && c.eat(".")) unless += "." + (c.ident() ?? c.fail("uses(ctx unless p.field): a field name"));   /* a parameter's field path, `opts.router` */ out.push([n, unless]); c.ws(); if (!c.eat(",")) { c.ws(); c.expect(")"); return out; } }
}
/** MO-12: `(router, theme)` — contexts the same declaration file declares. */
function contextNames(c: Cursor): string[] {
  c.expect("("); const out: string[] = [];
  for (;;) { c.ws(); if (c.eat(")")) return out; out.push(c.ident() ?? c.fail("a context name")); c.ws(); if (!c.eat(",")) { c.ws(); c.expect(")"); return out; } }
}

/** MO-10b: what a primitive's result is — a reader (`ref T`, an accessor), an io function, a value; or a tuple or record of
 *  those (only the result and its parts are declared). */
export type Part = "ref" | "fn" | "value" | "setup";
export type Shape = Part | "comp" | { items: Part[] } | { fields: [string, Part][] };   // "comp": the whole result is a component (MO-11f)
// Skip complete string and template literal types before interpreting
// punctuation. The arrow in a function type never closes an angle bracket.
function* typeChars(s: string, at: number) {
  for (let i = at; i < s.length; i++) {
    const ch = s[i];
    if (s.startsWith("//", i)) { i = s.indexOf("\n", i + 2); if (i < 0) return; i--; continue; }
    if (s.startsWith("/*", i)) { i = s.indexOf("*/", i + 2); if (i < 0) return; i++; continue; }
    if (ch === '"' || ch === "'" || ch === "`") { i = (quotedEnd(s, i, []) ?? s.length) - 1; continue; }
    if (ch !== ">" || s[i - 1] !== "=") yield i;
  }
}
/** EF-7b / R-f-6: a callback with exactly a void result discards the answer. */
export function voidCallback(t: string): boolean {
  const members = splitTop(t, "|").map(m => m.trim()).filter(m => m && m !== "undefined" && m !== "null");
  if (members.length !== 1) return false;
  let m = members[0].replace(/^(handler|action)\s+/, "");
  while (m.startsWith("(") && closesAt(m, 0) === m.length - 1) m = m.slice(1, -1).trim();
  if (m === "VoidFunction") return true;
  if (m.startsWith("<")) {
    const end = closesAt(m, 0);
    if (end === undefined) return false;
    m = m.slice(end + 1).trimStart();
  }
  const end = m.startsWith("(") ? closesAt(m, 0) : undefined;
  return end !== undefined && /^=>\s*void$/.test(m.slice(end + 1).trim());
}
export function closesAt(t: string, at: number): number | undefined {
  let depth = 0;
  for (const i of typeChars(t, at)) {
    if ("([{<".includes(t[i])) depth++;
    else if (")]}>".includes(t[i]) && --depth === 0) return i;
  }
}
/** A type's text without its comments: the crate reads tokens, and so sees none. A line comment's line break stays. */
function uncommented(s: string): string {
  if (!s.includes("//") && !s.includes("/*")) return s;
  let out = "";
  for (let i = 0; i < s.length;) {
    if (s.startsWith("//", i)) { const n = s.indexOf("\n", i); i = n < 0 ? s.length : n; }
    else if (s.startsWith("/*", i)) { const n = s.indexOf("*/", i + 2), end = n < 0 ? s.length : n + 2; out += s.slice(i, end).includes("\n") ? "\n" : " "; i = end; }
    else { const end = /["'`]/.test(s[i]) ? quotedEnd(s, i, []) ?? s.length : i + 1; out += s.slice(i, end); i = end; }
  }
  return out;
}
export function splitTop(s: string, seps: string): string[] {
  s = uncommented(s);
  const out: string[] = []; let depth = 0, from = 0, arrow = false;   // G5: `() => A | B` is one function returning `A | B`
  for (const i of typeChars(s, 0)) {
    const ch = s[i];
    if ("([{<".includes(ch)) depth++;
    else if (")]}>".includes(ch)) depth--;
    else if (depth === 0 && ch === "=" && s[i + 1] === ">") arrow = true;
    else if (depth === 0 && ((seps.includes(ch) && !(arrow && (ch === "|" || ch === "&"))) || (ch === "\n" && seps.includes(";") && memberBreak(s, i)))) { out.push(s.slice(from, i)); from = i + 1; arrow = false; }
  }
  out.push(s.slice(from)); return out.map(x => x.trim()).filter(x => x);
}
/** R-g (2026-12-14): a record type's members may be separated by line breaks alone, as TypeScript allows. A top-level
 *  break separates members unless the type goes on across it: the line ends with an operator or an opening bracket, or
 *  the next begins with `|`, `&`, `=>`, `?`, `.` or a closing bracket. */
export function memberBreak(s: string, at: number): boolean {
  const before = s.slice(0, at).trimEnd(), after = s.slice(at + 1).trimStart();
  return !(before === "" || after === "" || /[|&,;:([{<=?]$/.test(before) || before.endsWith("=>") || /^[|&=)\]}>?.]/.test(after));
}
/** MO-10b: an `io` function is a value here: what is handed on is no reader and no bare function. */
function partOf(t: string): Part {
  const { words, rest } = leading(t);
  if (words.some(w => w.name === "ref")) return "ref";
  return fnParamsText(ungroup(splitTop(splitTop(ungroup(rest), "|")[0] ?? "", "&")[0] ?? "")) !== null && !words.some(w => w.name === "io") ? "fn" : "value";
}
function shapeOf(t: string): Shape {
  t = ungroup(t);   // MO-10i (2026-12-13): `([A, B])` is the tuple
  if (/^readonly\s+\[/.test(t)) return shapeOf(t.replace(/^readonly\s+/, ""));   // MO-10b: a read-only tuple is a tuple (`as const` results)
  if (t.startsWith("[") && t.endsWith("]")) return { items: splitTop(t.slice(1, -1), ",").map(x => partOf(ungroup(unlabel(x)))) };
  if (t.startsWith("{") && t.endsWith("}")) return { fields: splitTop(t.slice(1, -1), ",;").flatMap(f => { const m = memberOf(f); return m.length ? m.map(([k, t]) => [k, partOf(t)] as [string, Part]) : /^[\w$]+\??$/.test(f) ? [[f.replace(/\?$/, ""), "value"] as [string, Part]] : []; }) };
  if (isComponentType(t)) return "comp";
  return partOf(t);
}
export function shapeHasRef(s?: Shape): boolean { return !!s && (s === "ref" || (typeof s === "object" && ("items" in s ? s.items : s.fields.map(f => f[1])).includes("ref"))); }

/** RG-4b, 07 §5: a destructuring pattern, `{ a, b: c, d = 1, e: { f }, ...rest }` or `[a, , b, ...rest]`. */
type Pat = { k: "name"; name: string; line: number } | { k: "obj"; props: { key: string; pat: Pat; dflt?: Expr }[]; rest?: Pat } | { k: "arr"; items: ({ pat: Pat; dflt?: Expr } | null)[]; rest?: Pat };
function parseRest(c: Cursor, close: string): Pat {
  c.i += 3; c.ws(); const line = c.line; const name = c.ident(); if (!name || KEYWORDS.has(name)) c.fail("a name for the rest"); c.ws();
  if (!c.startsWith(close)) c.fail(`a rest element is last, with no default: \`...${name}${close}\``);
  return { k: "name", name: name!, line };
}
function parsePattern(c: Cursor): Pat { return nested(c, () => parsePattern0(c)); }
function parsePattern0(c: Cursor): Pat {
  c.ws();
  if (c.eat("{")) {
    const props: { key: string; pat: Pat; dflt?: Expr }[] = [];
    for (;;) {
      c.ws(); if (c.startsWith("}")) break;
      if (c.startsWith("...")) { const rest = parseRest(c, "}"); c.expect("}"); return { k: "obj", props, rest }; }
      const kline = c.line; const key = c.ident() ?? c.fail("a field name"); c.ws();
      const pat: Pat = c.eat(":") ? parsePattern(c) : { k: "name", name: key, line: kline }; c.ws();
      const dflt = c.peek() === "=" && c.peek(1) !== "=" && c.peek(1) !== ">" ? (c.i++, c.ws(), parseExpr(c)) : undefined;
      props.push({ key, pat, dflt }); c.ws();
      if (!c.eat(",")) break;
    }
    c.ws(); c.expect("}"); return { k: "obj", props };
  }
  if (c.eat("[")) {
    const items: ({ pat: Pat; dflt?: Expr } | null)[] = [];
    for (;;) {
      c.ws(); if (c.startsWith("]")) break;
      if (c.startsWith(",")) { c.i++; items.push(null); continue; }
      if (c.startsWith("...")) { const rest = parseRest(c, "]"); c.expect("]"); return { k: "arr", items, rest }; }
      const pat = parsePattern(c); c.ws();
      const dflt = c.peek() === "=" && c.peek(1) !== "=" && c.peek(1) !== ">" ? (c.i++, c.ws(), parseExpr(c)) : undefined;
      items.push({ pat, dflt }); c.ws();
      if (!c.eat(",")) break;
    }
    c.ws(); c.expect("]"); return { k: "arr", items };
  }
  const line = c.line; const name = c.ident(); if (!name || KEYWORDS.has(name)) c.fail("a name to bind");
  return { k: "name", name: name!, line };
}
/** Each name a pattern binds, with its projection of `base` (a default applies when the field is `undefined`, as in JS).
 *  An object rest is `omit` of the named keys, of a node of its own (the checker marks a node it allows, MO-10f): Solid's live view in reactive scope, a copy of it when `snap` (a `let`). */
function expandPattern(pat: Pat, base: Expr, out: { name: string; e: Expr; line: number }[], snap = false) {
  const dfl = (v: Expr, d?: Expr): Expr => d ? { k: "if", c: { k: "bin", op: "===", l: v, r: { k: "lit", v: undefined } }, t: d, f: v } : v;
  if (pat.k === "name") out.push({ name: pat.name, e: base, line: pat.line });
  else if (pat.k === "obj") {
    for (const p of pat.props) expandPattern(p.pat, dfl({ k: "member", o: base, p: p.key }, p.dflt), out, snap);
    if (pat.rest) { const o: Expr = { k: "omit", e: { ...base }, keys: pat.props.map(p => p.key) }; expandPattern(pat.rest, snap ? { k: "rec", fields: [{ spread: o }] } : o, out, snap); }
  } else {
    pat.items.forEach((it, i) => { if (it) expandPattern(it.pat, dfl({ k: "index", o: base, i: { k: "lit", v: i } }, it.dflt), out, snap); });
    if (pat.rest) expandPattern(pat.rest, { k: "call", f: { k: "member", o: base, p: "slice" }, args: [{ k: "lit", v: pat.items.length }] }, out, snap);
  }
}
/** A right side that is read again per name without asking twice: a name or a path of names. */
const isPath = (e: Expr): boolean => e.k === "id" || (e.k === "member" && !e.opt && isPath(e.o));
/** At a block's `{ … } = e` or `[ … ] = e`: a destructuring declaration, not a read in the view. */
function destructuringAhead(c: Cursor): boolean {
  const open = c.peek(); if (open !== "{" && open !== "[") return false;
  let depth = 0, j = c.i;
  for (; j < c.src.length; j++) {
    const ch = c.src[j];
    if (ch === "{" || ch === "[") depth++;
    else if (ch === "}" || ch === "]") { if (--depth === 0) break; }
    else if (ch === "\"" || ch === "'") {
      for (j++; j < c.src.length && c.src[j] !== ch && c.src[j] !== "\n"; j++) if (c.src[j] === "\\") j++;
    } else if (c.src.startsWith("//", j)) {
      while (j < c.src.length && c.src[j] !== "\n") j++;
    } else if (c.src.startsWith("/*", j)) {
      const end = c.src.indexOf("*/", j + 2); if (end < 0) return false;
      j = end + 1;
    } else if (ch === "<" || ch === "`") return false;
  }
  const rest = c.src.slice(j + 1);
  return /^[ \t]*=(?![=>])/.test(rest);
}
/** RG-4b: `{ a, b } = e` is one equation per name, each a projection of `e` that keeps updating. */
function parseDestructuringDecl(c: Cursor): Decl[] {
  const line = c.line;
  const pat = parsePattern(c); c.ws(); c.expect("="); c.ws();
  { const m = JS_APIS.exec(c.src.slice(c.i).split("\n", 1)[0]); if (m?.index === 0 && !c.imported.has(m[1])) c.fail("a hook's pair is not .rx"); }   // `[n, setN] = createSignal(0)`: JS_API's hint — unless the module imports that name from a declared JS module (`[todos, setTodos] = createStore(…)`, MO-10i)
  let base = parseExpr(c);
  const out: Decl[] = [];
  if (!isPath(base)) { const t = `$$${++c.temps}`; out.push({ k: "eq", name: t, e: base, line }); base = { k: "id", name: t }; }
  const names: { name: string; e: Expr; line: number }[] = []; expandPattern(pat, base, names);
  for (const n of names) out.push({ k: "eq", name: n.name, e: n.e, line: n.line });
  return out;
}
/** One declaration, or the several a destructuring declares. */
function parseDecls1(c: Cursor): Decl[] {
  c.ws();
  const start = c.i;
  if (c.keyword("const")) { c.ws(); if (!destructuringAhead(c)) c.i = start; }   // 07 §2: `const x = e` is `x = e`
  if (destructuringAhead(c)) return parseDestructuringDecl(c);
  const d = parseDecl(c) as Decl & { rowFn?: Decl };
  if (d.k !== "eq" || !d.rowFn) return [d];
  const { rowFn, ...eq } = d; return [rowFn, eq as Decl];   // RG-2d: the row's fn, then the equation that maps it
}
/** RG-2d: `x = for y in xs { Decl*; e }` — each element of xs gets a row region, as a `for` row of a view does (RG-2a),
 *  and x is the list of the rows' values. Written out as a fn of one value parameter that declares the row
 *  (`x·row`), and an equation that instantiates it once per element (`perRow`; its argument `x·item` is the element).
 *  `·` is no RX identifier character, so neither name can be written. */
function parseRows(c: Cursor, name: string, line: number, type: string | undefined): Decl & { rowFn: Decl } {
  c.keyword("for"); c.ws(); const y = c.ident() ?? c.fail("for name"); c.ws();
  if (!c.keyword("in")) c.fail("in"); c.ws(); const xs = parseExpr(c); c.ws(); c.expect("{");
  const decls: Decl[] = [];
  for (;;) { c.ws(); if (!looksLikeDecl(c)) break; decls.push(...parseDecls1(c)); c.ws(); c.eat(";"); }
  c.ws(); if (c.startsWith("}")) c.fail("the row's value after its declarations (`for y in xs { … ; value }`)");
  const tail = parseExpr(c); c.ws(); c.expect("}");
  const fn = `${name}·row`, elem = `${name}·item`;
  return { k: "eq", name, e: { k: "call", f: { k: "id", name: fn }, args: [{ k: "id", name: elem }] }, line, ...(type !== undefined && { type }), perRow: { elem, xs }, rowFn: { k: "fn", name: fn, params: [{ name: y, ref: false }], decls, tail, line, row: true } };
}

function parseFn(c: Cursor, line: number, exported: boolean): Decl {
  let expected: string | undefined;
  const overloads: [number, string, [number, number][]][] = [];
  const shapes: [boolean, boolean][][] = [];
  let headerLine = line;
  for (;;) {
    c.ws(); const start = c.i;
    const name = c.ident() ?? c.fail("fn name");
    if (expected && expected !== name) c.fail("overload signatures must immediately precede the same function");
    c.ws(); const tparams = typeParams(c); c.ws(); c.expect("("); c.ws();
    const params: Param[] = [];
    const refs: [number, number][] = [];
    while (!c.startsWith(")")) {
      const refAt = c.i;
      const ref = c.keyword("ref"); c.ws();
      if (ref) refs.push([refAt - start, c.i - start]);
      const rest = c.eat("..."); c.ws();
      const pname = c.ident() ?? c.fail("param"); c.ws(false);
      const optional = c.eat("?");
      if (rest && (ref || optional)) c.fail("a non-optional value rest parameter");
      if (!rest && !optional && params.at(-1)?.optional) c.fail("an optional parameter after an optional parameter");
      const type = optType(c);
      c.scope.push(pname);
      params.push({ name: pname, ref, ...(rest && { rest }), ...(optional && { optional }), type });
      c.ws(); if (rest || !c.eat(",")) break; c.ws();
    }
    c.expect(")"); const ret = optType(c, true); const end = c.i; c.ws();
    if (!c.startsWith("=>") && !c.startsWith("{")) {
      if (!ret || params.some(p => !p.type)) c.fail("an overload requires typed parameters and a return type");
      // OV-1 (2026-12-13): an overload states types only; `ref` repeats the implementation's, the words are its alone
      if (params.some(p => p.type && typeWords(p.type).some(w => CONTRACT_WORDS.includes(w.name)))) c.fail("contract words (`key`, `keyed`, `tracked`, `handler`) on the implementation's parameters only, not an overload's");
      overloads.push([headerLine, c.src.slice(start, end).trimEnd(), refs]);
      shapes.push(params.map(p => [p.ref, !!p.rest]));
      expected = name;
      c.eat(";"); c.ws(); headerLine = c.line;
      if (c.keyword("export") !== exported) c.fail("the same export visibility on every overload");
      c.ws();
      if (!c.keyword("fn")) c.fail("a function implementation after the overload signatures");
      continue;
    }
    // OV-1: `ref` and rest where the implementation has them, at each position an overload has. The implementation's
    // rest gathers values, so an overload may take those positions as value parameters, or as a rest (2026-12-14:
    // solid-primitives' `update(object, keys, setter)` over `update(object, ...args)`).
    const restAt = params.findIndex(p => p.rest);
    const fits = ([r, rest]: [boolean, boolean], i: number) => {
      const p = restAt >= 0 && i >= restAt ? params[restAt] : params[i];
      return p !== undefined && (p.rest ? !r : !!r === !!p.ref && !rest);
    };
    if (shapes.some(o => !o.every(fits))) c.fail("an overload with `ref` and rest parameters where its implementation has them");
    const extra = { ...(exported && { exported }), ...(overloads.length && { overloads }) };
    if (c.eat("=>")) { c.ws(); return { k: "fn", name, tparams, params, ...extra, decls: [], tail: parseExpr(c), line, ret }; }
    c.expect("{");
    const decls: Decl[] = [];
    for (;;) { c.ws(); if (!looksLikeDecl(c)) break; decls.push(...parseDecls1(c)); c.ws(); c.eat(";"); }
    c.ws();
    // 07 §5b: `if (…) { return … }` and what follows it, or a `let`: the rest of the body is a value written as statements
    let tail: Expr;
    if (/^if\s*\(/.test(c.src.slice(c.i)) || c.peekIdent() === "let") tail = parseFnValue(c);
    else { c.keyword("return"); c.ws(); tail = parseExpr(c); c.ws(); c.eat(";"); }
    c.ws(); c.expect("}");
    return { k: "fn", name, tparams, params, ...extra, decls, tail, line, ret };
  }
}

function parseDecl(c: Cursor): Decl {
  c.ws();
  const scope = c.scope.length, { values, arm } = c;
  // what a declaration computes is a value (07 §5b); its own bodies of statements say otherwise (`parseBody`)
  c.values = true; c.arm = false;
  let d: Decl;
  try { d = parseDecl0(c); } finally { c.values = values; c.arm = arm; c.scope.length = scope; }
  if ("name" in d) { if (d.k === "source") c.sources.add(d.name); c.scope.push(d.name); }
  return d;
}
function parseDecl0(c: Cursor): Decl {
  const line = c.line;
  const named = () => /^(?:type\s*)?\{/.test(c.src.slice(c.i));
  const reexport = c.keyword("export");
  c.ws();
  if (reexport && !named()) {
    if (c.keyword("fn")) return parseFn(c, line, true);
    if (c.keyword("default")) { c.ws(); const d = parseDecl(c); if (d.k !== "component") c.fail("export default: only a component is a module's default export (the app's entry, MO-1c)"); d.exported = true; d.isDefault = true; return d; }
    const d = parseDecl(c); if (d.k === "import" || d.k === "effect" || d.k === "provide") c.fail("export of a non-declaration"); (d as { exported?: boolean }).exported = true; return d; }
  if (reexport || c.keyword("import")) {                              // 07 §1: `import pure? { a, b as c } from "m"` / `import X from "m"`
    c.ws();
    if (c.peek() === '"' || c.peek() === "'") {                                         // 07 §1a: `import "./styles.css"`, for its effect (a stylesheet, a polyfill)
      const from = parsePrimary(c); if (from.k !== "lit" || typeof from.v !== "string") c.fail("module path");
      if (/\.rx$/.test(from.v)) c.fail(`import ${JSON.stringify(from.v)}: an .rx module is imported for what it exports, \`import { … } from ${JSON.stringify(from.v)}\``);
      return { k: "import", names: [], from: from.v, pure: false, line };
    }
    const typeOnly = named() && c.keyword("type"); c.ws();
    const side = /^(server|client)\s+(pure\b|\{)/.test(c.src.slice(c.i)) ? (c.keyword("server") ? "server" as const : (c.keyword("client"), "client" as const)) : undefined; c.ws();   // 12 SF-5: `import server pure { q }`
    const pure = c.keyword("pure"); c.ws();
    const names: { name: string; alias: string }[] = [];
    if (c.eat("{")) { c.ws(); while (!c.startsWith("}")) { const name = c.ident() ?? c.fail("import name"); c.ws(); let alias = name; if (c.keyword("as")) { c.ws(); alias = c.ident() ?? c.fail("alias"); c.ws(); } names.push({ name, alias }); if (!typeOnly && !reexport) c.imported.add(alias); if (!c.eat(",")) break; c.ws(); } c.expect("}"); }
    else { const name = c.ident() ?? c.fail("import name"); names.push({ name: "default", alias: name }); c.imported.add(name); }
    c.ws(); if (!c.keyword("from")) c.fail("from"); c.ws();
    const from = parsePrimary(c); if (from.k !== "lit" || typeof from.v !== "string") c.fail("module path");
    const save = c.i; c.ws(false);
    if (typeOnly || reexport) { c.i = save; return { k: "import", names, from: from.v, pure, line, ...(typeOnly && { typeOnly }), ...(reexport && { reexport }) }; }
    const sd = side ? { side } : {};
    if (c.keyword("fails")) { c.ws(); const fails = parseClasses(c) ?? ["Error"]; return { k: "import", names, from: from.v, pure, line, fails, ...sd }; }   // R-f-8
    c.i = save;
    return { k: "import", names, from: from.v, pure, line, ...sd };
  }
  if (/^error\s+[A-Z]/.test(c.src.slice(c.i))) {                     // R-f-1: `error NotFound(id: number) => \`no user ${id}\``
    c.keyword("error"); c.ws(); const name = c.ident() ?? c.fail("error class name"); c.ws(false);
    const params: string[] = []; const ptypes: (string | undefined)[] = [];
    if (c.eat("(")) { c.ws(); while (!c.startsWith(")")) { params.push(c.ident() ?? c.fail("field")); ptypes.push(optType(c)); c.ws(); if (!c.eat(",")) break; c.ws(); } c.expect(")"); }
    const save = c.i; c.ws(false);
    if (c.eat("=>")) { c.ws(); return { k: "error", name, params, ptypes, msg: parseExpr(c), line }; }
    c.i = save;
    return { k: "error", name, params, ptypes, line };
  }
  if (/^(type|interface)\b/.test(c.src.slice(c.i))) {                // a TS type declaration: kept as text, not a binding
    const t0 = c.i; c.keyword("type") || c.keyword("interface");
    c.ws(); const name = c.ident() ?? c.fail("type name"); c.ws();
    typeParams(c); c.ws();   // retained verbatim in the type declaration
    if (c.eat("=")) { c.ws(); parseType(c, false, true); } else { c.expect("{"); let depth = 1; while (!c.eof() && depth) { if (c.peek() === "{") depth++; if (c.peek() === "}") depth--; c.i++; } }
    return { k: "typedecl", name, line, text: c.src.slice(t0, c.i) };
  }
  if (c.keyword("source")) {
    c.ws(); const name = c.ident() ?? c.fail("source name"); const tk = splitKey(optType(c)); const type = tk.type; c.ws();
    let key: string | undefined = tk.key;
    if (/^key\s+[A-Za-z_$][\w$]*\s*(=|:=)[^=>]/.test(c.src.slice(c.i))) { c.keyword("key"); c.ws(); key = c.ident() ?? c.fail("key name"); c.ws(); }   // ST-4a on a source
    if (c.eat(":=")) { c.ws(); return { k: "source", name, init: parseExpr(c), line, type, key }; }
    c.expect("="); c.ws();
    return { k: "source", name, init: parseExpr(c), line, question: true, type, key };   // ST-5: a source with a standing question
  }
  if (c.keyword("effect")) {
    c.ws(); const changes = c.keyword("changes");
    c.ws(); c.expect("("); c.ws();
    const inputs: Expr[] = [];
    while (!c.startsWith(")")) { inputs.push(parseExpr(c)); c.ws(); if (!c.eat(",")) break; c.ws(); }
    c.expect(")"); c.ws();
    const body = parseBody(c);
    if (changes && !inputs.length) c.fail("effect changes requires at least one input");
    return { k: "effect", ...(changes && { changes }), inputs, body, line };
  }
  if (c.keyword("deferred")) {
    c.ws(); const name = c.ident() ?? c.fail("deferred name"); const type = optType(c); c.ws(); c.expect("="); c.ws();
    return { k: "eq", name, e: parseExpr(c), line, deferred: true, type };
  }
  if (c.keyword("action")) {
    c.ws(); const name = c.ident() ?? c.fail("action name"); c.ws(); c.expect("("); c.ws();
    const params: string[] = []; const ptypes: (string | undefined)[] = [];
    let optionalFrom: number | undefined;
    while (!c.startsWith(")")) {
      const param = c.ident() ?? c.fail("param"); c.ws(false);
      if (c.eat("?")) optionalFrom ??= params.length;
      else if (optionalFrom !== undefined) c.fail("an optional parameter after an optional parameter");
      params.push(param); ptypes.push(optType(c)); c.ws(); if (!c.eat(",")) break; c.ws();
    }
    c.expect(")"); c.ws();
    // G7 (2026-12-13): `rejects(A | B)`, the failures the action hands to its caller's promise (R-f-6)
    let rejects: string[] | undefined;
    if (c.keyword("rejects")) {
      c.ws(); if (c.startsWith("{")) c.fail("`rejects` names what the action hands on, `rejects(NotFound | Offline)`: `rejects(Error)` is every failure");
      c.expect("("); rejects = [];
      for (;;) { c.ws(); rejects.push(c.ident() ?? c.fail("an error class")); c.ws(); if (c.eat(")")) break; c.expect("|"); }
      c.ws();
    }
    c.scope.push(...params);
    return { k: "action", name, params, ptypes, optionalFrom, ...(rejects && { rejects }), body: parseBody(c), line };
  }
  if (/^server\s+(fn|action)\b/.test(c.src.slice(c.i))) {             // 12 SF-1: `server fn f(a) { … }`
    c.keyword("server"); c.ws(); if (c.keyword("action")) c.fail("`server fn` (SF-1: one form — it is io when its body is; there is no `server action`)"); c.keyword("fn");
    c.ws(); const name = c.ident() ?? c.fail("server function name"); c.ws(); c.expect("("); c.ws();
    const params: string[] = []; const ptypes: (string | undefined)[] = [];
    while (!c.startsWith(")")) { params.push(c.ident() ?? c.fail("param")); ptypes.push(optType(c)); c.ws(); if (!c.eat(",")) break; c.ws(); }
    c.expect(")"); const ret = optType(c, true); c.ws();
    c.scope.push(...params);
    return { k: "server", name, params, ptypes, ret, body: parseBody(c), line };
  }
  if (c.keyword("context")) {                                         // RG-7: `context name: [source] Type [= default]`
    c.ws(); const name = c.ident() ?? c.fail("context name"); c.ws(false);
    let type: string | undefined; let source = false;
    if (c.peek() === ":" && c.peek(1) !== "=") { c.i++; c.ws(); source = c.keyword("source"); c.ws(); type = parseType(c, false, true); }
    const save = c.i; c.ws(false);
    if (c.peek() === "=" && c.peek(1) !== "=" && c.peek(1) !== ">") { c.i++; c.ws(); return { k: "context", name, type, source, dflt: parseExpr(c), line }; }
    c.i = save;
    return { k: "context", name, type, source, line };
  }
  if (c.keyword("provide")) { c.ws(); const name = c.ident() ?? c.fail("provide name"); c.ws(); c.expect("="); c.ws(); return { k: "provide", name, e: parseExpr(c), line }; }
  if (c.keyword("fn")) return parseFn(c, line, false);
  if (c.keyword("component")) {
    c.ws(); const name = c.ident() ?? c.fail("component name"); c.ws(); const tparams = typeParams(c); c.ws(); c.expect("("); c.ws();
    const sig = c.peek() === "{" ? parsePattern(c) : null;           // RG-4b: `component C({ a, b })` — each name a projection of props
    const noneDeclared = !sig && c.peek() === ")";
    const props = sig || c.peek() === ")" ? "props" : (c.ident() ?? c.fail("props name")); const propsType = optType(c); c.ws(); c.expect(")"); c.ws(); c.expect("{");   // `component C()`: no props (found by S-ai2-tracker)
    const { decls, body } = parseBlockBody(c);
    if (sig) { const names: { name: string; e: Expr; line: number }[] = []; expandPattern(sig, { k: "id", name: props }, names); decls.unshift(...names.map(n => ({ k: "eq" as const, name: n.name, e: n.e, line: n.line }))); }
    return { k: "component", name, tparams, props, decls, view: body, line, propsType, ...(!sig && props === "props" && noneDeclared ? { noProps: true } : {}) };
  }
  const save = c.i;
  if (c.keyword("const")) {
    const at = c.i; c.ws();
    // `const [n, setN] = useState(0)`: the habit is named, not read
    const api = JS_APIS.exec(c.src.slice(c.i).split("\n", 1)[0]);
    if (api && !c.imported.has(api[1])) { c.i = save; c.fail("declaration"); }
    if (c.i === at) c.fail("a name after `const`");
  }
  const name = c.ident();
  c.ws(false);
  let key: string | undefined; let type: string | undefined;
  if (name && !KEYWORDS.has(name)) { const tk = splitKey(optType(c)); type = tk.type; key = tk.key; c.ws(false); }
  if (name && !KEYWORDS.has(name) && /^key\s+[A-Za-z_$][\w$]*\s*=[^=>]/.test(c.src.slice(c.i))) { c.keyword("key"); c.ws(); key = c.ident() ?? c.fail("key name"); c.ws(false); }   // ST-4: `x key k = e`
  if (name && !KEYWORDS.has(name) && c.peek() === "=" && c.peek(1) !== "=" && c.peek(1) !== ">") {
    c.i++; c.ws();
    if (/^for\s+[A-Za-z_$][\w$]*\s+in\b/.test(c.src.slice(c.i))) {
      if (key !== undefined) c.fail("a row list (`x = for y in xs { … }`) keeps its rows by element: no `key` on it (key the list it maps, ST-4)");
      return parseRows(c, name, line, type);
    }
    return { k: "eq", name, e: parseExpr(c), line, key, type };
  }
  c.i = save;
  if (c.peekIdent() && /^[A-Za-z_$][A-Za-z0-9_$.\[\]]*\s*:=/.test(c.src.slice(c.i)))
    c.fail("W-2: write in reactive scope (no statement position)");
  if (["let", "var"].includes(c.peekIdent() ?? "")) c.fail("an equation is written `LIMIT = 3` or `const LIMIT = 3`; a value that changes is `source LIMIT := 3`");
  c.fail("declaration");
}

export function parseBlock(c: Cursor): Stmt[] { return nested(c, () => parseBlock0(c)); }
function parseBlock0(c: Cursor): Stmt[] {
  c.ws(); c.expect("{"); c.ws();
  const scope = c.scope.length;
  let out: Stmt[];
  try { out = parseBlockStmts(c); } finally { c.scope.length = scope; }
  c.expect("}");
  return out;
}
function parseBlockStmts(c: Cursor): Stmt[] {
  const out: Stmt[] = [];
  while (!c.startsWith("}")) { out.push(parseStmt(c), ...c.pendingStmts.splice(0)); c.ws(); c.eat(";"); c.ws(); }
  return out;
}
/** The body of an action, an effect, a server function: statements that run, not a value (07 §5b), its locals settled. */
function parseBody(c: Cursor): Stmt[] {
  const { values, assigns, consts } = c;
  c.values = false; c.assigns = new Map(); c.consts = new Set();
  try {
    const body = parseBlock(c), [step] = settled(c, body);
    if (step) assignment(c, step[1]);
    return body;
  } finally { c.values = values; c.assigns = assigns; c.consts = consts; }
}
/** `x = e` where nothing is assigned: the write or the `let` it stands for. */
function assignment(c: Cursor, at: number): never { c.i = at; c.fail("expected ':='"); }
/** 07 §5a: the assignments of a body to its own `let`s (locals.ts); what it assigns that is no local of it. */
function settled(c: Cursor, ss: Stmt[]): [string, number][] {
  const r = settle(ss, c.consts, c.assigns);
  if ("steps" in r) return r.steps;
  c.i = r.at;
  c.refuse("ASSIGNMENT", r.bad === "const" ? `\`${r.name}\` is bound once: declare it \`let ${r.name} = …\` in this body to assign it`
    : r.bad === "fn" ? `\`${r.name}\` is assigned a function: a local that changes holds data. Choose the function where it is bound, \`let ${r.name} = c ? f : g\``
    : "this body assigns its locals more than 24 times: compute a part of it in a `fn`");
}
/** 07 §5b: the rest of a fn's body, from its first `if (…)` or `let`: statements that only compute and answer a value. */
function parseFnValue(c: Cursor): Expr {
  const start = c.i, { assigns, consts } = c, scope = c.scope.length;
  c.assigns = new Map(); c.consts = new Set();
  let out: Expr | undefined;
  try { const ss = parseBlockStmts(c), steps = settled(c, ss); out = value(c, ss, true, steps); }
  finally { c.assigns = assigns; c.consts = consts; c.scope.length = scope; }
  if (out) return out;
  c.i = start;
  c.refuse("PARSE", "a fn computes a value: `x = e`, `const`, `if (…) { return … }` and a `return` (or a last expression) on every way through. For a loop use `map`, `filter` or `reduce`, and for a value that depends on a test `x = c ? a : b`; assigning a `let` again, a write and an `await` belong in an action");
}
/** What `ss` computes, if it does only that. `named`: the names it gives with `x = e`, none of which may be bound around it. */
function value(c: Cursor, ss: Stmt[], tail: boolean, named: [string, number][]): Expr | undefined {
  const taken = named.find(([n]) => c.scope.includes(n)); if (taken) assignment(c, taken[1]);
  const depth = c.depth;
  for (let n = steps(ss); n; n--) c.enter();
  c.depth = depth;
  const e = valueOf(ss, tail);
  if (e) c.steps.push(...named);
  return e;
}

export function parseStmts(src: string): Stmt[] {
  const c = new Cursor(src);
  const out: Stmt[] = [];
  c.ws();
  while (!c.eof()) { out.push(parseStmt(c), ...c.pendingStmts.splice(0)); c.ws(); c.eat(";"); c.ws(); }
  const [step] = settled(c, out); if (step) assignment(c, step[1]);
  return out;
}

/** A statement, with the line it starts on (2026-11-22): what a diagnostic about one statement of a long body is placed
 *  on — the `await` an advice is about, not the action's first line. A destructuring's statements share its line. */
function parseStmt(c: Cursor): Stmt { return nested(c, () => parseStmt1(c)); }
function parseStmt1(c: Cursor): Stmt {
  c.ws();
  const line = c.line, had = c.pendingStmts.length;
  const s = parseStmt0(c);
  s.line ??= line;
  for (const p of c.pendingStmts.slice(had)) p.line ??= line;
  return s;
}
function parseStmt0(c: Cursor): Stmt {
  c.ws();
  if (c.keyword("guess")) {
    c.ws(); const name = c.ident() ?? c.fail("target"); const path: Target["path"] = [];
    for (;;) { if (c.eat(".")) path.push(c.ident() ?? c.fail("member")); else if (c.eat("[")) { c.ws(); path.push(parseExpr(c)); c.ws(); c.expect("]"); } else break; }
    c.ws(); c.expect(":="); c.ws(); return { k: "optimistic", target: { name, path }, e: parseExpr(c) };
  }
  if (c.keyword("refresh")) { c.ws(); return { k: "refresh", name: c.ident() ?? c.fail("name") }; }
  if (c.keyword("affects")) { c.ws(); return { k: "affects", name: c.ident() ?? c.fail("name") }; }
  if (c.keyword("action")) { c.ws(); return { k: "action", body: parseBody(c) }; }
  const constant = c.keyword("const");
  const bound = (name: string, e: Expr, type?: string): Stmt => { const s: Stmt = { k: "let", name, e, ...(type !== undefined && { type }) }; if (constant) c.consts.add(s); c.scope.push(name); return s; };
  if (constant || c.keyword("let")) { c.ws();
    if (c.peek() === "{" || c.peek() === "[") {                      // 07 §5: a destructuring local — each name a snapshot, as in JS
      const pat = parsePattern(c); c.ws(); c.expect("="); c.ws();
      let base = parseExpr(c); const out: Stmt[] = [];
      if (!isPath(base)) { const t = `$$${++c.temps}`; out.push({ k: "let", name: t, e: base }); base = { k: "id", name: t }; }
      const names: { name: string; e: Expr; line: number }[] = []; expandPattern(pat, base, names, true);
      for (const n of names) out.push(bound(n.name, n.e));
      if (!out.length) c.fail("a destructuring that binds nothing");
      c.pendingStmts.push(...out.slice(1)); return out[0];
    }
    const name = c.ident() ?? c.fail("let name"); const type = optType(c); c.ws(); c.expect("="); c.ws(); return bound(name, parseExpr(c), type); }
  if (c.keyword("try")) {                                              // AC-7
    c.ws(); const body = parseBlock(c); c.ws();
    let catchName: string | undefined, handler: Stmt[] | undefined, fin: Stmt[] | undefined;
    let catchClasses: string[] | undefined;
    if (c.keyword("catch")) { c.ws(); if (c.eat("(")) { c.ws(); catchName = c.ident() ?? c.fail("catch name"); c.ws(false); if (c.eat(":")) catchClasses = parseClasses(c); c.ws(); c.expect(")"); } c.ws(); handler = parseBlock(c); c.ws(); }
    if (c.keyword("finally")) { c.ws(); fin = parseBlock(c); }
    if (!handler && !fin) c.fail("catch or finally");
    return { k: "try", body, catchName, catchClasses, handler, fin };
  }
  if (c.keyword("throw")) { c.ws(); return { k: "throw", e: parseExpr(c) }; }
  if (c.keyword("return")) { c.ws(false); if (c.peek() === "}" || c.peek() === ";" || c.peek() === "\n" || c.eof()) return { k: "return" };
    const e = parseExpr(c);
    // 07 §5: `return await e` (with its `catch` too) is the `let` that waits, then the return of what it holds
    if (e.k === "await" || e.k === "catch" && e.e.k === "await") { const t = `$$${++c.temps}`; c.pendingStmts.push({ k: "return", e: { k: "id", name: t } }); return { k: "let", name: t, e }; }
    return { k: "return", e }; }
  if (c.keyword("if")) {                                               // imperative `if (c) { … } else { … }`
    c.ws(); c.expect("("); c.ws(); const cond = parseExpr(c); c.ws(); c.expect(")"); c.ws();
    const t = c.peek() === "{" ? parseBlock(c) : [parseStmt(c), ...c.pendingStmts.splice(0)]; c.ws();
    let f: Stmt[] = [];
    if (c.keyword("else")) { c.ws(); f = c.peek() === "{" ? parseBlock(c) : [parseStmt(c), ...c.pendingStmts.splice(0)]; }
    return { k: "sif", c: cond, t, f };
  }
  if (c.keyword("for")) {                                              // 07 §5: `for (const x of e) { … }` — a loop over what `e` holds now, its body imperative scope
    c.ws(); c.expect("("); c.ws();
    if (!(c.keyword("const") || c.keyword("let"))) c.fail("`for (const x of e) { … }`: the loop of imperative scope binds one name per turn");
    c.ws(); const name = c.ident() ?? c.fail("loop variable"); c.ws();
    if (!c.keyword("of")) c.fail("`of`: the loop of imperative scope is `for (const x of e) { … }`");
    c.ws(); const e = parseExpr(c); c.ws(); c.expect(")"); c.ws();
    c.scope.push(name); const body = parseBlock(c); c.scope.pop();
    return { k: "for", name, e, body };
  }
  // write?  target := expr
  const save = c.i;
  let name = c.ident();
  let ctx = false;
  if (name === "use") { c.ws(); name = c.ident() ?? c.fail("provision name"); ctx = true; }   // `use p := e`: a write through a provision (O-4, RG-7)
  if (name && (!KEYWORDS.has(name) || ctx)) {
    const path: Target["path"] = [];
    for (;;) {
      if (c.eat(".")) path.push(c.ident() ?? c.fail("member"));
      else if (c.eat("[")) { c.ws(); path.push(parseExpr(c)); c.ws(); c.expect("]"); }
      else break;
    }
    c.ws(false);
    if (c.eat(":=")) {
      c.ws(); const e = parseExpr(c), target = { name, path, ctx };
      // 07 §5: `x := await e` (with its `catch` too) is the `let` that waits, then the write of what it holds. A computed
      // key would be read after the wait though it is written before it, so that one stays two steps
      if ((e.k === "await" || e.k === "catch" && e.e.k === "await") && path.every(p => typeof p === "string" || p.k === "lit")) {
        const t = `$$${++c.temps}`; c.pendingStmts.push({ k: "write", target, e: { k: "id", name: t } }); return { k: "let", name: t, e };
      }
      return { k: "write", target, e };
    }
    // 07 §5a: a local assigned again, or a step of a value; `settle` says which
    if (!path.length && !ctx && c.peek() === "=" && c.peek(1) !== "=" && c.peek(1) !== ">") {
      const s: Extract<Stmt, { k: "expr" }> & { to?: string } = { k: "expr", e: { k: "lit", v: undefined }, to: name };
      c.assigns.set(s, c.i); c.i++; c.ws(); s.e = parseExpr(c); return s;
    }
  }
  c.i = save;
  return { k: "expr", e: parseExpr(c) };
}

// ---- expressions ----
/** An expression, with any trailing `catch (x: A | B) => alt` (R-f-4): looser than every operator, so the conditional's arms stop before it. */
export function parseExpr(c: Cursor): Expr {
  const base = c.depth;   // each `catch` of a chain is a level of what it builds
  try { return parseExpr0(c); } finally { c.depth = base; }
}
function parseExpr0(c: Cursor): Expr {
  const start = c.i;
  let e = parseExprNoCatch(c);
  for (;;) {
    const save = c.i; c.ws();
    const clause = c.i;
    if (!c.keyword("catch")) { c.i = save; return e; }
    c.enter();
    c.ws(); let name: string | undefined, classes: string[] | undefined;
    if (c.eat("(")) { c.ws(); name = c.ident() ?? c.fail("catch name"); c.ws(false); if (c.eat(":")) classes = parseClasses(c); c.ws(); c.expect(")"); c.ws(); }
    c.expect("=>"); c.ws();
    const alt = parseExprNoCatch(c);
    if (c.startsWith("->") && e.k === "await" && !e.init) {
      const at = c.i;
      c.i += 2;
      c.ws();
      parseUnary(c);
      const text = c.src.slice(start, c.i).trim();
      const example = /[\n`]/.test(text) || [...text].length > 160 ? "await load(id) -> initial catch => fallback"
        : [c.src.slice(start, clause), c.src.slice(at, c.i), c.src.slice(clause, at)].map(s => s.trim()).join(" ");
      c.i = at;
      c.refuse("PARSE", "the initial value goes before `catch`. Write `" + example + "`");
    }
    e = { k: "catch", e, name, classes, alt };
  }
}
function parseExprNoCatch(c: Cursor): Expr { return nested(c, () => parseExprNoCatch0(c)); }
function parseExprNoCatch0(c: Cursor): Expr {
  c.ws();
  if (c.startsWith("draft") && /^draft\s*\(/.test(c.src.slice(c.i)) && (() => {   // ST-3: `draft(e) { d.k := v }` — contextual: only with a block after the parens
    let i = c.i + 5, depth = 0; while (i < c.src.length) { const ch = c.src[i]; if (ch === "(") depth++; else if (ch === ")") { depth--; if (depth === 0) break; } i++; }
    return /^\s*\{/.test(c.src.slice(i + 1));
  })()) {
    c.keyword("draft"); c.ws(); c.expect("("); c.ws(); const seed = parseExpr(c); c.ws(); c.expect(")"); c.ws();
    return { k: "draft", seed, body: parseBody(c) };
  }
  {                                                                   // 07 §3: TS arrow functions, verbatim — `x => e`, `(a, b) => e`
    const save = c.i; const params: string[] = []; const ptypes: (string | undefined)[] = []; let ok = false;
    let rest = false, optionalFrom: number | undefined, ret: string | undefined;
    const { arm } = c, scope = c.scope.length;
    if (c.peek() === "(") {
      c.i++; c.ws(); ok = true;
      while (!c.startsWith(")")) {
        rest = c.eat("...");
        const id = c.ident();
        if (!id) { ok = false; break; }
        params.push(id); c.ws();
        if (!rest && c.eat("?")) { optionalFrom ??= params.length - 1; c.ws(); }
        else if (!rest && optionalFrom !== undefined) { ok = false; break; }
        if (c.startsWith(":") && !c.startsWith(":=")) {
          c.i++; c.ws();
          let t: string;
          try { t = parseType(c, false, true).trim(); }
          catch (e) { if (!(e instanceof ParseError)) throw e; ok = false; break; }
          if (!t) { ok = false; break; }
          ptypes.push(t); c.ws();
        } else ptypes.push(undefined);
        if (rest || !c.eat(",")) break;
        c.ws();
      }
      if (ok && c.eat(")")) {
        c.ws(false);
        if (c.peek() === ":" && c.peek(1) !== "=") {   // `(x: T): U => e`, the answer's type
          const at = c.i; c.i++; c.ws();
          try { ret = parseType(c, true); if (!c.startsWith("=>")) ret = undefined; } catch (e) { if (!(e instanceof ParseError)) throw e; }
          if (ret === undefined) c.i = at;
        }
        ok = c.startsWith("=>");
      } else ok = false;
    }
    else { const id = c.ident(); if (id && !KEYWORDS.has(id)) { params.push(id); c.ws(false); ok = c.startsWith("=>"); } }
    if (ok) {
      const shape = { ...(rest ? { rest } : {}), ...(optionalFrom === undefined ? {} : { optionalFrom }) };
      c.expect("=>"); c.ws();
      c.scope.push(...params);
      let f: { body: Expr; stmts?: Stmt[] } | undefined, failed: unknown;
      try { f = parseArrowBody(c); } catch (e) { failed = e; } finally { c.scope.length = scope; }
      // `c ? (a) : b => e`: the arrow is `b => e`, unless the conditional's own `:` follows
      let whole = ret === undefined || !arm;
      if (!whole) { const at = c.i; c.ws(); whole = c.peek() === ":"; c.i = at; }
      if (whole) {
        if (!f) throw failed;
        return { k: "fn", params, ...shape, ...f, ...(ptypes.some(Boolean) ? { ptypes } : {}), ...(ret !== undefined && { ret }) };   // 07 §3: `(v: string) => …`, the type is TypeScript's
      }
    }
    c.i = save;
  }
  if (c.keyword("fn")) {
    c.ws(); c.expect("("); c.ws(); const params: string[] = [];
    while (!c.startsWith(")")) { params.push(c.ident() ?? c.fail("param")); c.ws(); if (!c.eat(",")) break; c.ws(); }
    c.expect(")"); c.ws(); c.expect("=>"); c.ws();
    return { k: "fn", params, body: parseExpr(c) };
  }
  const cond = parseBin(c, 0);
  c.ws(false);
  if (c.startsWith("as") && /^as\s+[^\s=:]/.test(c.src.slice(c.i))) c.refuse("PARSE", "Give the binding or function result a checked type in place of an `as` cast. For example, write `items: string[] = []` or `fn make(): Row => …`. For text from an input or a URL, look it up in the list of what it can be: `KINDS.find(k => k === text) ?? KINDS[0]`");
  if (c.startsWith(":=")) c.fail("W-2: write in reactive scope (no statement position)");   // U: the grammar has no position for a write here
  if (c.peek() === "?" && c.peek(1) !== ".") {                         // E-11: `c ? a : b`, TS verbatim (ruled 2026-10-22: the only spelling)
    c.i++; c.ws(); const { arm } = c; c.arm = true; let t: Expr; try { t = parseExprNoCatch(c); } finally { c.arm = arm; } c.ws(); c.expect(":"); c.ws(); const f = parseExprNoCatch(c);
    return { k: "if", c: cond, t, f };
  }
  return cond;
}

/** An arrow's body, after its `=>`: an expression, or a block. A block is the value it computes where only a value can be
 *  (07 §5b), and wherever it names its steps as a fn does (`x = e`, then the result); else statements that run. */
function parseArrowBody(c: Cursor): { body: Expr; stmts?: Stmt[] } {
  const { assigns, consts, arm } = c;
  c.assigns = new Map(); c.consts = new Set(); c.arm = false;
  try {
    let block: ParseError | undefined;
    if (c.peek() === "{") {
      const at = c.i, noted = c.steps.length;
      let stmts: Stmt[] | undefined;
      // refused for its depth, or for what it assigns: no other reading of it is any better
      try { stmts = parseBlock(c); } catch (e) { if (!(e instanceof ParseError) || e.code === "NESTING_TOO_DEEP" || c.assigns.size) throw e; block = e; }
      if (stmts?.some(st => st.to !== undefined || !(st.k === "expr" && st.e.k === "id"))) {
        const named = settled(c, stmts);
        if (c.values || named.length) { const body = value(c, stmts, named.length > 0, named); if (body) return { body }; }
        if (named.length) assignment(c, named[0][1]);
        return { body: { k: "lit", v: undefined }, stmts };
      }
      c.steps.length = noted;
      c.assigns.clear();
      c.i = at;
    }
    c.arm = arm;
    // neither reads: the reading that went further says what is wrong
    try { return { body: parseExpr(c) }; } catch (e) { throw block && e instanceof ParseError && block.at > e.at ? block : e; }
  } finally { c.assigns = assigns; c.consts = consts; c.arm = arm; }
}

const LEVELS: string[][] = [["??"], ["||"], ["&&"], ["===", "!==", "==", "!="], ["<=", ">=", "<", ">"], ["+", "-"], ["*", "/", "%"]];
// 02 E-6a: `===` is `==`, but against a written `null` or `undefined`, where `==` is true of both, as in JS
const OP_ALIAS: Record<string, string> = { "===": "==", "!==": "!=" };
const nothing = (e: Expr) => e.k === "lit" && (e.v === null || e.v === undefined);
function parseBin(c: Cursor, lvl: number): Expr {
  if (lvl >= LEVELS.length) return parseUnary(c);
  let l = parseBin(c, lvl + 1);
  const base = c.depth;   // each operator of a chain is a level of what it builds
  try {
    for (;;) {
      c.ws(false);
      // A minus can start a new expression and '<' can begin markup.
      if (lvl + 1 === LEVELS.length && c.peek() === "\n") {
        const end = c.i;
        c.ws();
        if (!(c.peek() === "?" && c.peek(1) !== ".") &&
          !LEVELS.some(ops => ops.some(op => op !== "-" && op !== "<" && c.startsWith(op)))) c.i = end;
      }
      const op = LEVELS[lvl].find(o => c.startsWith(o) && !(o === "-" && c.peek(1) === ">"));
      if (!op) return l;
      c.i += op.length; c.ws(); c.enter();
      const r = parseBin(c, lvl + 1);
      l = { k: "bin", op: nothing(l) || nothing(r) ? op : OP_ALIAS[op] ?? op, l, r };
    }
  } finally { c.depth = base; }
}
function parseUnary(c: Cursor): Expr { return nested(c, () => parseUnary0(c)); }
function parseUnary0(c: Cursor): Expr {
  c.ws();
  if (c.keyword("typeof")) return { k: "un", op: "typeof", e: parseUnary(c) };
  if (c.eat("!")) return { k: "un", op: "!", e: parseUnary(c) };
  if (c.peek() === "-" && c.peek(1) !== ">") { c.i++; return { k: "un", op: "-", e: parseUnary(c) }; }
  if (c.keyword("pre")) {
    c.ws(); const name = c.ident() ?? c.fail("pre name"); c.ws(false);
    if (c.eat("->")) { c.ws(); return { k: "pre", name, init: parseUnary(c) }; }
    return { k: "pre", name };
  }
  if (c.keyword("peek")) { c.ws(); return { k: "peek", e: parseUnary(c) }; }
  if (c.keyword("await")) {
    const stream = c.eat("*"); c.ws(); const e = parseUnary(c);
    if (e.k === "call" && e.f.k === "member" && e.f.p === "all" && e.f.o.k === "id" && e.f.o.name === "Promise" && e.args.length === 1 && !c.imported.has("Promise") && asksTogether(e.args[0])) e.f = { k: "id", name: PROMISE_ALL };
    c.ws(false);   // `await*`: the latest answer of a stream (ST-6b)
    if (c.eat("->")) { c.ws(); return { k: "await", e, init: parseUnary(c), stream }; }
    return { k: "await", e, stream };
  }
  if (c.keyword("latest")) { c.ws(); return { k: "latest", e: parseUnary(c) }; }
  if (c.keyword("throw")) { c.ws(); return { k: "throw", e: parseUnary(c) }; }   // R-f-3: a throw expression (TC39's shape)
  if (c.keyword("use")) { c.ws(); return { k: "use", name: c.ident() ?? c.fail("context name") }; }
  if (c.startsWith("pending?")) { c.i += 8; c.ws(); return { k: "pending", e: parseUnary(c) }; }
  return parsePostfix(c);
}
/** 07 §3: type arguments at a call, `f<T>(…)`: a balanced `<…>` written right after the callee (no space) and followed
 *  directly by `(`; else null (`a < b` stays a comparison). The list may span lines, so a formatter that breaks a long
 *  type does not turn the call into comparisons. */
/** 07 §3: whether `text`, between a call's `<` and `>`, is TypeScript type arguments: a comma-separated list of types
 *  that a type grammar consumes completely, as TypeScript decides when it tries them and falls back to comparisons.
 *  `a<b && c>(d)`, `a<b + c>(d)` and `a<b[c+1]>(d)` are comparisons; `f<{ a: string }[]>(x)`, `f<A | B>(x)`,
 *  `f<(x: T) => U>(x)`, `f<K extends keyof T ? T[K] : never>(x)` are calls. (The crate's `looks_like_types`, token for token.) */
type TyTok = { w: string } | { lit: "num" | "str" } | { p: string };   // a number is a type after `-`, a string is not
const TY_PUNCT = ["...", "=>", "-?", "+?", "<", ">", "(", ")", "[", "]", "{", "}", ",", ";", ":", "?", "|", "&", ".", "=", "-", "+"];
const TY_RESERVED = new Set(["extends", "keyof", "typeof", "readonly", "new", "import", "is", "in", "as", "this"]);
/** R4 (RFC 11): the index just past the string or template literal opening at `s[j]`, with the spans of a template's own
 *  substitutions in `subs`. A substitution is scanned as code: braces nest, and a string or template inside it is skipped
 *  whole, so `${"}"}` does not end it. Null when the literal is not closed. */
export function quotedEnd(s: string, j: number, subs: [number, number][]): number | null {
  const q = s[j]; j++;
  while (j < s.length) {
    if (s[j] === "\\") j += 2;
    else if (s[j] === q) return j + 1;
    else if (q === "`" && s[j] === "$" && s[j + 1] === "{") {
      const start = j + 2; let depth = 1; j = start;
      while (depth > 0) {
        if (j >= s.length) return null;
        const c = s[j];
        if (c === "{") { depth++; j++; }
        else if (c === "}") { if (--depth === 0) subs.push([start, j]); j++; }
        else if (c === '"' || c === "'" || c === "`") { const e = quotedEnd(s, j, []); if (e === null) return null; j = e; }
        else j++;
      }
    } else j++;
  }
  return null;
}
function tyTokens(s: string): { t: TyTok[]; nl: boolean[] } | null {   // the tokens, and whether a line break comes before each (a member of an object type may end at one)
  const out: TyTok[] = [], nl: boolean[] = []; let j = 0, brk = false;
  const wordCh = (c: string) => /[\w$]/.test(c) || c.charCodeAt(0) >= 0x80;
  while (j < s.length) {
    const ch = s[j];
    if (/\s/.test(ch)) { brk ||= ch === "\n" || ch === "\r"; j++; continue; }
    nl.push(brk); brk = false;
    if (ch === '"' || ch === "'" || ch === "`") {
      const subs: [number, number][] = []; const e = quotedEnd(s, j, subs); if (e === null) return null; j = e;
      if (subs.some(([a, z]) => !oneType(s.slice(a, z)))) return null;   // a template literal type's substitution is a type: `${c+1}` makes the whole a comparison
      out.push({ lit: "str" }); continue;
    }
    if (/[0-9]/.test(ch)) { while (j < s.length && /[A-Za-z0-9._]/.test(s[j])) j++;
      if (/[eE]/.test(s[j - 1]) && /[+-]/.test(s[j]) && /[0-9]/.test(s[j + 1])) { j++; while (j < s.length && /[0-9]/.test(s[j])) j++; }
      out.push({ lit: "num" }); continue; }
    if (wordCh(ch)) { const k = j; while (j < s.length && wordCh(s[j])) j++; out.push({ w: s.slice(k, j) }); continue; }
    const p = TY_PUNCT.find(p => s.startsWith(p, j)); if (!p) return null;   // `+`, `-?`, `+?` only as a mapped type's modifiers; elsewhere the grammar refuses them
    out.push({ p }); j += p.length;
  }
  return { t: out, nl };
}
export function looksLikeTypes(text: string): boolean { return tyGrammar(text, false); }
function oneType(text: string): boolean { return tyGrammar(text, true); }   // one type, consumed whole (a template literal type's substitution)
// The type grammar also protects declarations from losing a contract on an unreadable type.
function contractType(c: Cursor, t: string, answer = false) {
  const plain = withoutWords(stripTypeComments(t), [...TYPE_WORDS]);
  if (!tyGrammar(plain, true, true)) c.fail(`cannot read declaration type \`${t}\` — check its syntax or simplify the type so RX can check its contract`);
  strayCleanup(c, t, answer);
}
function strayCleanup(c: Cursor, t: string, answer = false) {
  if (strayRelease(t, answer)) c.refuse("CONTRACT_WORD_UNREAD", `\`cleanup\` in \`${t}\` sits where no contract is read: RX takes a release only from the call that answers it, \`on(f: () => void): cleanup () => void\` or \`(cleanup () => void) | undefined\`, not through a promise, a record's field, a list, a parameter or an alias — move the word to the function that answers the release, or drop it and the caller keeps the release and calls it (EF-5a)`);
}
function tyGrammar(text: string, one: boolean, declaration = false): boolean {
  const tk = tyTokens(text); if (!tk) return false; const { t, nl } = tk;
  let i = 0;
  const isP = (k: number, p: string) => { const x = t[k]; return !!x && "p" in x && x.p === p; };
  const isW = (k: number, w?: string) => { const x = t[k]; return !!x && "w" in x && (w === undefined || x.w === w); };
  const isLit = (k: number, kind?: "num" | "str") => { const x = t[k]; return !!x && "lit" in x && (kind === undefined || x.lit === kind); };
  const at = (p: string) => isP(i, p), atWord = (w: string) => isW(i, w);
  const eat = (p: string) => at(p) ? (i++, true) : false;
  const eatWord = (w: string) => atWord(w) ? (i++, true) : false;
  const name = () => isW(i) ? (i++, true) : false;
  const OPEN = ["(", "[", "{"], CLOSE = [")", "]", "}"];
  const list = (): boolean => { for (;;) { if (!ty()) return false; if (!eat(",")) return true; if (i === t.length) return true; } };
  const ty = (): boolean => {
    if (fnType()) return true;
    if (!union()) return false;
    if (eatWord("extends")) { if (!union()) return false; return eat("?") && ty() && eat(":") && ty(); }   // a conditional type
    return true;
  };
  const fnType = (): boolean => {   // `(…) => T`, `<T>(…) => T`, `new (…) => T`; a parenthesized type is not one
    const start = i; eatWord("abstract"); const ctor = eatWord("new");
    if (at("<")) { i++; if (!typeParams()) { i = start; return false; } }
    if (!at("(")) { i = start; return false; }
    let depth = 0, k = i;
    for (; k < t.length; k++) { const x = t[k]; if ("p" in x && OPEN.includes(x.p)) depth++; else if ("p" in x && CLOSE.includes(x.p)) { if (--depth === 0) break; } }
    if (!isP(k + 1, "=>")) { if (ctor) return false; i = start; return false; }
    i++;
    const from = i;
    if (declaration) while (eat("(")) {}
    const extra = i - from;
    if (!params(")")) return false;
    for (let j = 0; j < extra; j++) if (!eat(")")) return false;
    return eat("=>") && ret();
  };
  const ret = (): boolean => {   // a type, or a predicate `x is T` / `asserts x [is T]`
    const save = i;
    if (eatWord("asserts") && name()) { if (eatWord("is")) return ty(); return true; }
    i = save; if (name() && eatWord("is")) return ty();
    i = save;
    if (!ty()) return false;
    if (declaration) eatWord("instantiates");
    return true;
  };
  const typeParams = (): boolean => {
    for (;;) {
      eatWord("const"); eatWord("in"); eatWord("out");
      if (!name()) return false;
      if (eatWord("extends") && !ty()) return false;
      if (eat("=") && !ty()) return false;
      if (eat(">")) return true; if (!eat(",")) return false; if (eat(">")) return true;
    }
  };
  const params = (close: string): boolean => {
    for (;;) {
      if (eat(close)) return true;
      eat("...");
      if (at("{") || at("[")) { if (!skipBalanced()) return false; } else if (!name()) return false;
      eat("?");
      if (eat(":") && !ty()) return false;
      if (eat("=")) return false;   // no initializer in a type
      if (eat(close)) return true; if (!eat(",")) return false;
    }
  };
  const skipBalanced = (): boolean => {
    let depth = 0;
    for (; i < t.length; i++) { const x = t[i]; if ("p" in x && OPEN.includes(x.p)) depth++; else if ("p" in x && CLOSE.includes(x.p)) { if (--depth === 0) { i++; return true; } } }
    return false;
  };
  const union = (): boolean => { eat("|"); for (;;) { if (!intersection()) return false; if (!eat("|")) return true; } };
  const intersection = (): boolean => { eat("&"); for (;;) { if (!operator()) return false; if (!eat("&")) return true; } };
  const operator = (): boolean => {
    if (declaration && fnType()) return true;
    if (eatWord("keyof") || (isW(i + 1, "symbol") && eatWord("unique")) || eatWord("readonly")) return operator();
    if (atWord("infer") && isW(i + 1) && !isW(i + 1, "extends")) {
      i += 2;
      return !eatWord("extends") || union();
    }
    return postfix();
  };
  const postfix = (): boolean => {
    if (!primary()) return false;
    while (at("[") && !nl[i]) { i++; if (eat("]")) continue; if (!(ty() && eat("]"))) return false; }
    return true;
  };
  const args = (): boolean => {   // after a name: `<T, U>`
    if (nl[i] || !eat("<")) return true;
    for (;;) { if (!ty()) return false; if (eat(">")) return true; if (!eat(",")) return false; if (eat(">")) return true; }
  };
  const dotted = (): boolean => { while (eat(".")) if (!name()) return false; return true; };
  const primary = (): boolean => {
    const x = t[i]; if (!x) return false;
    if ("lit" in x) { i++; return true; }
    if ("p" in x) {
      if (x.p === "-") { i++; if (isLit(i, "num")) { i++; return true; } return false; }
      if (x.p === "(") { i++; return ty() && eat(")"); }
      if (x.p === "[") { i++; return tuple(); }
      if (x.p === "{") { i++; return object(); }
      return false;
    }
    if (x.w === "typeof") { i++; if (!atWord("import")) return name() && dotted() && args(); }
    if (atWord("import")) {
      i++; if (!(eat("(") && isLit(i, "str"))) return false; i++;
      if (eat(",") && at("{")) { if (!skipBalanced()) return false; eat(","); }
      return eat(")") && dotted() && args();
    }
    if (!TY_RESERVED.has(x.w) || x.w === "this") { i++; return dotted() && args(); }
    return false;
  };
  const tuple = (): boolean => {
    for (;;) {
      if (eat("]")) return true;
      eat("...");
      const save = i; if (name()) { eat("?"); if (!eat(":")) i = save; }   // a labelled element, `name?: T`
      if (!ty()) return false;
      eat("?");
      if (eat("]")) return true; if (!eat(",")) return false;
    }
  };
  const propName = (): boolean => (isW(i) || isLit(i)) ? (i++, true) : false;
  const object = (): boolean => {
    for (;;) { if (eat("}")) return true; if (!member()) return false; if (eat("}")) return true; if (!(eat(",") || eat(";") || nl[i])) return false; }
  };
  const member = (): boolean => {
    const save = i;   // a call or construct signature: `(…): T`, `<T>(…): T`, `new (…): T`
    if (atWord("new") && (isP(i + 1, "(") || isP(i + 1, "<"))) i++;
    if (at("(") || at("<")) { if (eat("<") && !typeParams()) return false; return eat("(") && params(")") && (!eat(":") || ret()); }
    i = save;
    if ((at("-") || at("+")) && isW(i + 1, "readonly")) i++;   // modifiers: `readonly`, `+readonly`, `-readonly`, `get`/`set` accessors
    if (atWord("readonly") && !(isP(i + 1, ":") || isP(i + 1, "?") || isP(i + 1, "(") || isP(i + 1, ",") || isP(i + 1, ";") || isP(i + 1, "}"))) i++;
    if ((atWord("get") || atWord("set")) && (isW(i + 1) || isLit(i + 1) || isP(i + 1, "["))) i++;
    if (eat("[")) {   // an index signature `[k: string]: T`, a mapped type `[K in T as U]-?: V`, or a computed name `[Symbol.iterator]`
      const s2 = i;
      if (name() && eat(":")) { if (!(ty() && eat("]"))) return false; }
      else { i = s2;
        if (name() && eatWord("in")) { if (!ty()) return false; if (eatWord("as") && !ty()) return false; if (!eat("]")) return false; }
        else { i = s2; if (!propName()) return false; if (!dotted()) return false; if (!eat("]")) return false; } }
    } else if (!propName()) return false;
    void (eat("?") || eat("-?") || eat("+?"));
    if (at("(") || at("<")) { if (eat("<") && !typeParams()) return false; return eat("(") && params(")") && (!eat(":") || ret()); }   // a method
    if (eat(":")) return ty();
    return declaration;   // a member with no type is `any` in a declaration but not in an object type literal
  };
  return (one ? ty() : list()) && i === t.length;
}
function typeArgsAt(s: string, i: number): { text: string; end: number } | null {
  if (s[i] !== "<") return null; let depth = 0;
  for (let j = i; j < s.length; j++) {
    const ch = s[j];
    if (ch === '"' || ch === "'" || ch === "`") { const e = quotedEnd(s, j, []); if (e === null) return null; j = e - 1; continue; }   // R4: a string type argument is skipped whole (`f<"}">(x)`)
    if ("<([{".includes(ch)) depth++;
    else if (")]}".includes(ch) || (ch === ">" && s[j - 1] !== "=")) {
      if (--depth === 0) { const text = s.slice(i + 1, j).trim(); return ch === ">" && s[j + 1] === "(" && looksLikeTypes(text) ? { text, end: j + 1 } : null; }
    }
  }
  return null;
}
function parseItem(c: Cursor): Expr {
  if (!c.eat("...")) return inside(c);
  c.ws();
  return { k: "spread", e: inside(c) };
}
/** An expression inside brackets, where no `:` of a conditional outside them can follow. */
function inside(c: Cursor): Expr { const { arm } = c; c.arm = false; try { return parseExpr(c); } finally { c.arm = arm; } }

function parsePostfix(c: Cursor): Expr {
  const base = c.depth;   // each member, index and call of a chain is a level of what it builds
  try { return parsePostfix0(c); } finally { c.depth = base; }
}
function parsePostfix0(c: Cursor): Expr {
  let e = parsePrimary(c); let targs: string | undefined;
  for (;;) {
    // A member access continues its receiver. A new '(' or '[' may start a statement.
    const end = c.i;
    c.ws();
    if (!c.startsWith("?.") && !(c.peek() === "." && c.peek(1) !== ".")) c.i = end;
    if (c.peek() === "<" && (e.k === "id" || e.k === "member")) { const t = typeArgsAt(c.src, c.i); if (!t) return e; c.i = t.end; targs = t.text; continue; }
    const opt = c.startsWith("?.(") || c.startsWith("?.<");
    if (opt) {
      c.i += 2;
      if (c.peek() === "<") {
        const t = typeArgsAt(c.src, c.i) ?? c.fail("type arguments and a call after `?.`");
        c.i = t.end; targs = t.text;
      }
    }
    if (opt || c.startsWith("?.") || c.startsWith(".") || c.peek() === "[" || c.peek() === "(") c.enter();
    if (!opt && c.eat("?.")) { if (c.peek() === "[") { c.i++; c.ws(); const i = parseExpr(c); c.ws(); c.expect("]"); e = { k: "index", o: e, i, opt: true }; } else e = { k: "member", o: e, p: c.ident() ?? c.fail("member"), opt: true }; }
    else if (c.eat(".")) e = { k: "member", o: e, p: c.ident() ?? c.fail("member") };
    else if (c.peek() === "[") { c.i++; c.ws(); const i = parseExpr(c); c.ws(); c.expect("]"); e = { k: "index", o: e, i }; }
    else if (c.peek() === "(") {
      c.i++; c.ws(); const args: Expr[] = [];
      while (!c.startsWith(")")) { args.push(parseItem(c)); c.ws(); if (!c.eat(",")) break; c.ws(); }
      c.expect(")"); e = { k: "call", f: e, args, ...(targs ? { targs } : {}), ...(opt && { opt: true }) }; targs = undefined;
    } else return e;
  }
}
/** A quoted string or template's cooked escape (07 §3). */
function stringEscape(c: Cursor): string {
  c.i++; // backslash
  if (c.eof()) c.fail("unterminated string escape");
  const ch = c.peek(); c.i++;
  const hex = (count: number) => {
    const digits = c.src.slice(c.i, c.i + count);
    if (digits.length !== count || !/^[0-9a-f]+$/i.test(digits)) c.fail("expected hex digits in string escape");
    c.i += count;
    return parseInt(digits, 16);
  };
  switch (ch) {
    case "n": return "\n";
    case "r": return "\r";
    case "t": return "\t";
    case "b": return "\b";
    case "f": return "\f";
    case "v": return "\v";
    case "\r": c.eat("\n"); return "";
    case "\n": case "\u2028": case "\u2029": return "";
    case "x": return String.fromCharCode(hex(2));
    case "u": {
      let cp: number;
      if (c.eat("{")) {
        const digits = /^[0-9a-f]+/i.exec(c.src.slice(c.i))?.[0];
        if (!digits) c.fail("expected hex digits in string escape");
        c.i += digits.length; c.expect("}");
        cp = parseInt(digits, 16);
      } else {
        cp = hex(4);
        if (cp >= 0xd800 && cp <= 0xdbff && c.eat("\\u")) {
          const low = hex(4);
          if (low < 0xdc00 || low > 0xdfff) c.fail("invalid Unicode scalar in string escape");
          cp = 0x10000 + ((cp - 0xd800) << 10) + low - 0xdc00;
        }
      }
      if (cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) c.fail("invalid Unicode scalar in string escape");
      return String.fromCodePoint(cp);
    }
    case "0": if (!/^[0-9]$/.test(c.peek())) return "\0";
  }
  if (/^[0-9]$/.test(ch)) c.fail("legacy numeric string escape");
  return ch;
}
function parsePrimary(c: Cursor): Expr {
  c.ws();
  if (/^<style\b/.test(c.src.slice(c.i))) {                           // 07 CSS-5: a stylesheet as a value — its class map
    const line = c.line; c.i += "<style".length; c.ws(); if (!c.eat(">")) c.fail("CSS-5: a class map is `<style>…</style>`, with no attributes");
    const end = c.src.indexOf("</style>", c.i); if (end < 0) c.fail("expected </style>");
    const css = sheetText(c.src.slice(c.i, end)); c.i = end + "</style>".length; return { k: "stylemap", css, line };
  }
  if (/^server\s+fn\s*\(/.test(c.src.slice(c.i))) {                   // 12 SF-1d: an anonymous server fn, for whatever wraps it
    c.keyword("server"); c.ws(); c.keyword("fn"); c.ws(); c.expect("("); c.ws();
    const params: string[] = []; const ptypes: (string | undefined)[] = [];
    while (!c.startsWith(")")) { params.push(c.ident() ?? c.fail("param")); ptypes.push(optType(c)); c.ws(); if (!c.eat(",")) break; c.ws(); }
    c.expect(")"); const ret = optType(c, true); c.ws();
    return { k: "serverfn", params, ptypes, ret, body: parseBody(c) };
  }
  const ch = c.peek();
  if (ch === "`") {                                                   // template literal
    c.i++; const parts: (string | Expr)[] = []; let s = "";
    while (!c.eof() && c.peek() !== "`") {
      if (c.startsWith("${")) { c.i += 2; if (s) parts.push(s); s = ""; c.ws(); parts.push(parseExpr(c)); c.ws(); c.expect("}"); continue; }
      if (c.peek() === "\\") s += stringEscape(c);
      else if (c.eat("\r")) { c.eat("\n"); s += "\n"; }
      else { s += c.peek(); c.i++; }
    }
    c.expect("`"); if (s || !parts.length) parts.push(s); return { k: "tpl", parts };
  }
  if (ch === '"' || ch === "'") {
    c.i++; let s = "";
    while (!c.eof() && c.peek() !== ch) {
      if (c.peek() === "\\") s += stringEscape(c);
      else { s += c.peek(); c.i++; }
    }
    c.expect(ch); return { k: "lit", v: s };
  }
  const num = /^\d[\d_]*(\.\d+)?/.exec(c.src.slice(c.i));
  if (num) { c.i += num[0].length; return { k: "lit", v: Number(num[0].replace(/_/g, "")) }; }
  if (c.eat("(")) { c.ws(); const e = inside(c); c.ws(); c.expect(")"); return e; }
  if (c.eat("[")) {
    c.ws(); const items: Expr[] = [];
    while (!c.startsWith("]")) { items.push(parseItem(c)); c.ws(); if (!c.eat(",")) break; c.ws(); }
    c.expect("]"); return { k: "arr", items };
  }
  if (c.eat("{")) {
    c.ws(); const fields: ({ key: string; v: Expr; computed?: Expr } | { spread: Expr })[] = [];
    while (!c.startsWith("}")) {
      if (c.eat("...")) { c.ws(); fields.push({ spread: parseExpr(c) }); c.ws(); if (!c.eat(",")) break; c.ws(); continue; }
      if (c.eat("[")) {
        // 02 E-13: a field keyed by a value, `[K]: e` — K a name, or a path of one (`ns.K`); the checker holds it to an import
        c.ws(); let path = c.ident() ?? c.fail("a computed key: a name, or a path of one (`[K]`, `[ns.K]`)");
        let computed: Expr = { k: "id", name: path };
        while (c.startsWith(".")) { c.i++; const p = c.ident() ?? c.fail("a computed key: a name, or a path of one (`[K]`, `[ns.K]`)"); path += "." + p; computed = { k: "member", o: computed, p }; }
        c.ws(); c.expect("]"); c.ws(); c.expect(":"); c.ws();
        fields.push({ key: `[${path}]`, v: parseExpr(c), computed }); c.ws(); if (!c.eat(",")) break; c.ws(); continue;
      }
      const key = c.ident() ?? (c.peek() === '"' || c.peek() === "'" ? String((parsePrimary(c) as { v: unknown }).v) : c.fail("field")); c.ws();
      if (c.eat(":")) { c.ws(); fields.push({ key, v: inside(c) }); } else fields.push({ key, v: { k: "id", name: key } });
      c.ws(); if (!c.eat(",")) break; c.ws();
    }
    c.expect("}"); return { k: "rec", fields };
  }
  if (c.keyword("true")) return { k: "lit", v: true };
  if (c.keyword("false")) return { k: "lit", v: false };
  if (c.keyword("undefined")) return { k: "lit", v: undefined };
  if (c.keyword("null")) return { k: "lit", v: null };
  const id = c.ident();
  if (id === "new" && /^[ \t]+[A-Za-z_$]/.test(c.src.slice(c.i))) { c.ws(false); c.fail("expression"); }   // JS_NEW
  if (id) return { k: "id", name: id };
  if (c.peek() === "/") return parseRegex(c);
  c.fail("expression");
}

/** CSS-5: a sheet written in braces and backquotes, as a JSX file has to, is the text between them. */
function sheetText(css: string): string {
  const m = /^(\s*\{\s*`)([^`\\]*)`\s*\}\s*$/.exec(css);
  return m && !m[2].includes("${") ? m[1].replace(/[^\n]/g, " ") + m[2] : css;   // the lines stay where they are
}
/** 07 §3: `/…/flags`. One with `g` or `y` keeps its place between calls (`lastIndex`), so it is written where a string
 *  method is given it, and no name ever holds it. */
function parseRegex(c: Cursor): Expr {
  const start = c.i; c.i++;
  let cls = false;
  while (!c.eof() && !/[\n\r]/.test(c.peek()) && (cls || c.peek() !== "/")) {
    const ch = c.peek(); if (ch === "\\") c.i++; else if (ch === "[") cls = true; else if (ch === "]") cls = false;
    if (!c.eof()) c.i++;
  }
  c.expect("/");
  const flags = c.i; while (/^[A-Za-z]$/.test(c.peek())) c.i++;
  const regex = c.src.slice(start, c.i);
  if (/[gy]/.test(c.src.slice(flags, c.i)) && !/\.(match|matchAll|replace|replaceAll|search|split)\($/.test(c.src.slice(0, start).trimEnd())) {
    c.i = start;
    c.refuse("REGEX_STATE", `${regex} remembers where it stopped (\`g\`, \`y\`), so the same test answers differently the next time: write it where it is used, \`text.replaceAll(${regex}, …)\` (or \`match\`, \`matchAll\`, \`replace\`, \`search\`, \`split\`), or drop the flag to test a string`);
  }
  return { k: "lit", v: { regex } };
}

// ---- markup ----
// Markup continues until `closeTag` is seen (or end of input for top level).
function parseMarkup(c: Cursor, closeTag: string | null): Markup[] { return nested(c, () => parseMarkup0(c, closeTag)); }
function parseMarkup0(c: Cursor, closeTag: string | null): Markup[] {
  const out: Markup[] = [];
  const inElement = closeTag !== null && closeTag !== "}";
  let broke = false;   // JSX whitespace (07: elements are JSX): whitespace that holds a line break is not text — except between two text runs, which it joins with one space
  for (;;) {
    if (inElement) {
      let s = ""; while (!c.eof() && " \t\r\n".includes(c.peek())) { s += c.peek(); c.i++; }
      broke = s.includes("\n");
      if (s && !broke && !c.startsWith(`</${closeTag}>`) && out.length) out.push({ k: "text", s: " " });   // same-line whitespace between nodes is a space
    } else c.ws();
    if (c.eof()) { if (closeTag !== null) c.fail(`expected </${closeTag}>`); return out; }
    if (closeTag !== null && closeTag !== "}" && c.startsWith(`</${closeTag}>`)) { c.i += closeTag.length + 3; return out; }   // `""` is a fragment's close tag
    if (closeTag === "}" && c.startsWith("}")) { c.i++; return out; }
    const line = c.line;                                             // for diagnostics: the line a reader or an application is on
    if (c.startsWith("<")) { out.push({ ...parseElement(c), line }); continue; }
    if (c.startsWith("{")) {
      c.i++; c.ws();
      const ctl = parseControl(c);                                   // `{if …}` / `{for …}` / `{loading …}` inside an element
      if (ctl) { c.ws(); c.expect("}"); out.push({ ...ctl, line }); continue; }
      const e = parseExpr(c); c.ws(); c.expect("}"); out.push({ k: "read", e, line }); continue;
    }
    if (!inElement) { const ctl = parseControl(c); if (ctl) { out.push({ ...ctl, line }); continue; } }
    if (closeTag === null && looksLikeDecl(c)) c.fail("declaration after markup: a block is declarations, then its view");
    // text up to < { } or newline; a line's trailing whitespace is not text (JSX)
    const start = c.i;
    let s = "";
    while (!c.eof() && !"<{}\n".includes(c.peek())) { s += c.peek(); c.i++; }
    if (c.peek() === "\n" || c.eof()) s = s.replace(/[ \t\r]+$/, "");
    if (!inElement) {
      // outside an element, bare text is not markup: a block is declarations, then markup
      if (s.trim() === "") { if (c.peek() === "\n") c.i++; continue; }
      const call = closeTag === "}" && !out.length && /^([a-zA-Z_$][\w$]*(?:\.[a-zA-Z_$][\w$]*)*)[ \t]*\(/.exec(s);
      if (call) {
        c.i = start;
        if (hint(c.src, start, "")) c.fail("expected a declaration or markup");
        c.refuse("PARSE", "A component starts with declarations. Bind a result with `x = " + call[1] + "(…)`. For a subscription that returns a cleanup, use `effect () { return " + call[1] + "(…) }`");
      }
      if (s.includes(":=")) c.fail("W-2: write in reactive scope (no statement position)");
      c.fail("expected a declaration or markup");
    }
    if (broke && out.length && out[out.length - 1].k === "text") out.push({ k: "text", s: " " });   // text on two lines: one space between
    if (s) out.push({ k: "text", s });
  }
}
/** Control forms of a view: `if c { … } else if d { … } else { … }`, `for x in e { … }`, `loading … { … }`. Bare at block level, braced inside elements. */
function parseControl(c: Cursor): Markup | null {
  const save = c.i;
  if (c.keyword("if")) {
    c.ws(); const cond = parseExpr(c); c.ws();
    if (!c.startsWith("{")) { c.i = save; return null; }              // `if … then …` is an expression (E-11)
    c.expect("{");
      const t = parseBlockBody(c); c.ws();
      let f: { decls: Decl[]; body: Markup[] } = { decls: [], body: [] };
      if (c.keyword("else")) {
        c.ws(); const at = c.i;
        if (c.keyword("if")) {                                          // `else if c { … }` is `else { if c { … } }`
          c.i = at; const next = parseControl(c);
          if (!next) c.fail("a block after `else if`: else if c { … }");
          f = { decls: [], body: [next] };
        } else { c.expect("{"); f = parseBlockBody(c); }
      }
      return { k: "mif", c: cond, t: t.body, tDecls: t.decls, f: f.body, fDecls: f.decls };
  }
  if (c.keyword("loading")) {
      c.ws(); let on: Expr | undefined;
      if (c.keyword("on")) { c.ws(); c.expect("("); c.ws(); on = parseExpr(c); c.ws(); c.expect(")"); c.ws(); }
      if (!c.keyword("fallback")) c.fail("fallback"); c.ws(); c.expect("{");
      const fallback = parseMarkup(c, "}"); c.ws(); c.expect("{");
      const { decls, body } = parseBlockBody(c);
      return { k: "loading", on, fallback, decls, body };
  }
  if (c.keyword("portal")) {                                         // RG-8: `portal { … }` / `portal to(e) { … }`
      c.ws(); let to: Expr | undefined;
      if (c.keyword("to")) { c.ws(); c.expect("("); c.ws(); to = parseExpr(c); c.ws(); c.expect(")"); c.ws(); }
      c.expect("{"); const { decls, body } = parseBlockBody(c);
      return { k: "portal", to, decls, body };
  }
  if (c.keyword("errored")) {
      c.ws(); if (!c.keyword("fallback")) c.fail("fallback"); c.ws(false);
      let errName: string | undefined;
      let classes: string[] | undefined;
      if (c.eat("(")) { c.ws(); errName = c.ident() ?? c.fail("error name"); c.ws(false); if (c.eat(":")) classes = parseClasses(c); c.ws(); c.expect(")"); }   // `fallback(e)` / `fallback(e: A | B)` (R-f-4)
      c.ws(); c.expect("{");
      const fallback = parseMarkup(c, "}"); c.ws(); c.expect("{");
      const { decls, body } = parseBlockBody(c);
      return { k: "errored", fallback, decls, body, errName, classes };
  }
  {                                                                                          // MO-11k: `view (a, b) { … }`, only with names in the parentheses and a block after them
    const save = c.i;
    if (c.keyword("view")) {
      c.ws(); let prop: string | undefined; if (!c.startsWith("(")) { const n = c.ident(); if (n && !KEYWORDS.has(n)) { prop = n; c.ws(); } }   // a named render prop
      const params: string[] = []; let ok = c.eat("(");
      while (ok) { c.ws(); if (c.eat(")")) break; const n = c.ident(); if (!n || KEYWORDS.has(n)) { ok = false; break; } params.push(n); c.ws(); if (!c.eat(",") && !c.startsWith(")")) ok = false; }
      if (ok) { c.ws(); if (c.eat("{")) { const { decls, body } = parseBlockBody(c); return { k: "mview", ...(prop ? { prop } : {}), params, decls, body }; } }
    }
    c.i = save;
  }
  if (c.keyword("for")) {
      c.ws(); const name = c.ident() ?? c.fail("for name"); c.ws();
      if (!c.keyword("in")) c.fail("in"); c.ws(); const xs = parseExpr(c); c.ws(); c.expect("{");
      const { decls, body } = parseBlockBody(c);
      return { k: "mfor", name, xs, decls, body };
  }
  return null;
}
/** RG-4e: an element that applies a component held in a value reads that value: `<props.icon …>`, or `<Icon …>` for an
 *  equation `Icon` that takes a prop or picks by a condition. The expression is written as its first attribute, `TAG`, so
 *  what looks at an element's attributes sees the read. `held`: the names in scope bound to such an equation (false: to
 *  anything else); `props`: the names in scope that are a component's props. The crate's `applied_values`. */
function appliedValues(decls: Decl[], view: Markup[], above: Map<string, boolean>, aboveProps: Set<string>, bound: string[] = []) {
  const held = new Map(above), props = new Set(aboveProps);
  for (const n of bound) { held.set(n, false); props.delete(n); }
  for (const d of decls) if ("name" in d) { held.set(d.name, false); props.delete(d.name); } else if (d.k === "import") for (const n of d.names) { held.set(n.alias, false); props.delete(n.alias); }
  for (const d of decls) if (d.k === "eq" && !d.perRow && (d.e.k === "if" || d.e.k === "member" && d.e.o.k === "id" && props.has(d.e.o.name))) held.set(d.name, true);
  for (const d of decls) if (d.k === "component") { const inner = new Map(held); inner.set(d.props, false); appliedValues(d.decls, d.view, inner, new Set([...props, d.props])); }
  const walk = (ms: Markup[]) => {
    for (const m of ms) switch (m.k) {
      case "el": {
        const [head, ...path] = m.tag.split(".");
        const e: Expr | undefined = path.length && /^[a-z_$]/.test(head) ? path.reduce<Expr>((o, p) => ({ k: "member", o, p }), { k: "id", name: head }) : /^[A-Z]/.test(m.tag) && held.get(m.tag) ? { k: "id", name: m.tag } : undefined;
        if (e) m.attrs.unshift({ name: TAG, e });
        walk(m.children); break;
      }
      case "mif": appliedValues(m.tDecls, m.t, held, props); appliedValues(m.fDecls, m.f, held, props); break;
      case "mfor": appliedValues(m.decls, m.body, held, props, [m.name]); break;
      case "mview": appliedValues(m.decls, m.body, held, props, m.params); break;
      case "loading": walk(m.fallback); appliedValues(m.decls, m.body, held, props); break;
      case "errored": appliedValues([], m.fallback, held, props, m.errName ? [m.errName] : []); appliedValues(m.decls, m.body, held, props); break;
      case "portal": appliedValues(m.decls, m.body, held, props); break;
    }
  };
  walk(view);
}
/** A reactive block body: declarations, then markup, up to the closing `}` (03: any block is decls then view). */
function parseBlockBody(c: Cursor): { decls: Decl[]; body: Markup[] } {
  const decls: Decl[] = [];
  for (;;) {
    c.ws();
    if (!looksLikeDecl(c)) break;
    decls.push(...parseDecls1(c)); c.ws(); c.eat(";");
  }
  return { decls, body: parseMarkup(c, "}") };
}
function looksLikeDecl(c: Cursor) {
  const save = c.i; c.ws();
  const r = destructuringAhead(c) || c.startsWith("source ") || c.startsWith("effect") || c.startsWith("fn ") || c.startsWith("component ") || c.startsWith("const ") || c.startsWith("deferred ") || c.startsWith("action ") || c.startsWith("provide ") || c.startsWith("context ") || c.startsWith("import ") || c.startsWith("export ") || c.startsWith("type ") || c.startsWith("interface ") || /^error\s+[A-Z]/.test(c.src.slice(c.i)) || /^server\s+(fn|action)\b/.test(c.src.slice(c.i)) ||
    (() => { const id = c.ident(); c.ws(false); if (!id || KEYWORDS.has(id)) return false; if (c.peek() === ":" && c.peek(1) !== "=") return true; const ok = (c.peek() === "=" && c.peek(1) !== "=") || /^key\s+[A-Za-z_$][\w$]*\s*=[^=>]/.test(c.src.slice(c.i)); return ok; })();
  c.i = save; return r;
}
function parseElement(c: Cursor): Markup {
  c.expect("<");
  if (c.eat(">")) return { k: "el", tag: "", attrs: [], children: parseMarkup(c, "") };   // fragment `<>…</>`
  const tag = c.tagName() ?? c.fail("tag");
  // 07 §6b CSS-1: a stylesheet is raw text — no `{…}` holes exist. CSS-1a: a `<style>` written with attributes is the
  // HTML element, parsed as any element is (its attributes and children are expressions and markup)
  const afterTag = c.i; c.ws();
  const sheet = tag === "style" && c.eat(">");
  if (tag === "style" && !sheet && c.src.slice(c.i).startsWith("ref")) c.fail("CSS-5: a class map is a declaration, `styles = <style>…</style>` — TSRX's `<style ref={styles}>` assigns into a variable, and a name here is bound once, by its declaration");
  if (!sheet) c.i = afterTag;
  if (sheet) {
    const end = c.src.indexOf("</style>", c.i); if (end < 0) c.fail("expected </style>");
    const css = sheetText(c.src.slice(c.i, end)); c.i = end + "</style>".length;
    return { k: "style", css };
  }
  const attrs: { name: string; e: Expr }[] = [];
  // RG-2e: `key={e}` on a component is no prop: the component is the one row of a list of `e`
  const line = c.line, component = /^[A-Z]/.test(tag) || tag.includes(".");
  let key: Expr | undefined;
  const made = (children: Markup[]): Markup => { const el = { k: "el" as const, tag, attrs, children }; return key ? { k: "mfor", name: KEY_ROW, xs: { k: "arr", items: [key] }, decls: [], body: [{ ...el, line } as Markup] } : el; };
  for (;;) {
    c.ws();
    if (c.eat("/>")) return made([]);
    if (c.eat(">")) break;
    if (c.startsWith("{")) {                                            // 07 §4: a spread attribute, `{...e}`: every field of e, in order with the named ones
      c.eat("{"); c.ws(); if (!c.eat("...")) c.fail("attr: an attribute in braces is a spread, `{...props}`"); c.ws();
      attrs.push({ name: "...", e: parseExpr(c) }); c.ws(); c.expect("}"); continue;
    }
    const name = c.tagName() ?? c.fail("attr"); c.ws(false);
    if (component && name === "key") {
      if (key) c.fail("RG-2e: one `key` on a component");
      if (!c.eat("=")) c.fail("RG-2e: `key` on a component is the identity it lives by: write `key={id}`");
      c.ws(); if (c.eat("{")) { c.ws(); key = parseExpr(c); c.ws(); c.expect("}"); } else key = parsePrimary(c);
      continue;
    }
    if (!c.eat("=")) { attrs.push({ name, e: { k: "lit", v: true } }); continue; }   // boolean attribute
    c.ws();
    if (c.eat("{")) {
      c.ws();
      // a block given to a component or an event runs; elsewhere in markup it is the value it computes (07 §5b)
      const { values } = c; c.values = !component && !name.startsWith("on") && name !== "ref";
      try { attrs.push({ name, e: parseExpr(c) }); } finally { c.values = values; }
      c.ws(); c.expect("}");
    }
    else attrs.push({ name, e: parsePrimary(c) });
  }
  return made(parseMarkup(c, tag));
}
