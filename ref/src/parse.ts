// Hand-rolled scanner/parser for the abstract syntax (spec/02-core.md §1).
import { NAMES, isPrelude } from "./names.ts";
import type { Decl, Expr, Markup, Param, Program, Stmt, Target } from "./ast.ts";
import { SPANS, spanOf, spanned, SOURCES } from "./ast.ts";
import type { Shape as ContentShape } from "./content.ts";
import { contentShapeOf } from "./signature.ts";

/** A parse error; `code` names the habit it looks like when `hint` recognises one (guide/diagnostics.md), else `PARSE`. */
/** 07 ruling 14: one \`catch\` per \`try\` — two kinds of failure handled apart nest two (round H, re-check 18's c08: a second
 *  \`catch\` failed inside its own body, \`expected '}'\`, with no fix). The edits paste round after round: a third \`catch\`
 *  nests once more. The crate's \`second_catch\`. */
export const secondCatch = (tryLine: number, line: number) => `a \`try\` takes one \`catch\` (07 ruling 14: a typed \`catch (e: A)\` rethrows every other failure) — to handle two kinds apart, nest two \`try\`s: write \`try { try\` in place of \`try\` (line ${tryLine}) and \`} catch\` in place of \`catch\` (line ${line}); the inner \`catch\` takes its kind, the outer one the rest`;
export class ParseError extends Error { code = "PARSE"; at?: number; }   // at: where the parse stopped
/** `n`, spanned from `start` to where the cursor is (the crate's `ex`, `st`): its place in the text (`SPANS`). */
function ex<T extends object>(start: number, n: T, c: { i: number }): T { SPANS.set(n, [start, c.i]); return n; }
/** `n` at `span` (a name's, where a destructuring's statement is the name's). */
function at<T extends object>(n: T, span: [number, number] | undefined): T { if (span) SPANS.set(n, span); return n; }

const JS_APIS = /\b(useState|useReducer|useMemo|useCallback|useEffect|useRef|createSignal|createMemo|createEffect|createStore|createResource|createAsync)\s*\(/;
/** `e as T`: TypeScript's assertion, which the language does not have (2026-11-27). */
/** 07 §2 (2026-11-29): `e as T`, where it is written: the expression's node, and the type (several `as`, in order). */
export const CASTS = new WeakMap<object, string>();
const AS_LINE = /=[^=>].*[\w$)\]"'`]\s+as\s+["'`(\[{A-Za-z_$]/;   // an equation's line that holds one (the failure is at its end)
const AS_CAST = /^as\s+\S|^=[^=>].*[\w$)\]"'`]\s+as\s+["'`(\[{A-Za-z_$]/;
/** N5-6: whether offset `p` is in a fn's body — the innermost `{` open before it is on a line that begins `fn f…` (or
 *  `export fn f…`). The crate's `in_fn_body`. */
function inFnBody(src: string, p: number): boolean {
  let depth = 0;
  for (let k = p - 1; k >= 0; k--) {
    const c = src[k];
    if (c === "}") depth++;
    else if (c === "{") { if (depth === 0) return /^\s*(export\s+)?fn\s+[A-Za-z_$]/.test(src.slice(src.lastIndexOf("\n", k - 1) + 1, k)); depth--; }
  }
  return false;
}
/** 07 §3 (round G, re-check 17's c03): a closure's parameter is a name — and where the parameter written is a pattern of
 *  names whose closure ends on its line (`({ pageParam }) => fetchPhotos(pageParam)`), the message prints that closure
 *  with one name, as it pastes: `(ctx) => fetchPhotos(ctx.pageParam)`. A pattern with a default, a rest or a quoted key,
 *  and a body where a name is a record's key, print the general form. The crate's `pattern_param_msg`. */
export function patternParamMsg(line: string): string {
  const fix = patternParamFix(line);
  return fix ? `a closure's parameter is a name in .rx: take the value whole and read its parts — write ${fix} (07 §3)` : "a closure's parameter is a name in .rx: take the value whole and read its parts, `(kv) => kv[0] + kv[1]`, or `([k, v])` as `(kv) => { let [k, v] = kv; … }` in imperative code (07 §3)";
}
function patternParamFix(line: string): string | undefined {
  const m = /\(\s*([[{][^()]*?[\]}])\s*(?::\s*([^()=]*?))?\s*\)\s*=>\s*/.exec(line); if (!m) return undefined;
  const pat = m[1], ty = m[2]?.trim(), obj = pat.startsWith("{");
  // the pattern's names, each with its path below the one name
  const paths: [string, string][] = []; let i = 0;
  const ws = () => { while (i < pat.length && /\s/.test(pat[i])) i++; };
  const ident = () => { const x = /^[A-Za-z_$][\w$]*/.exec(pat.slice(i)); if (!x) return undefined; i += x[0].length; return x[0]; };
  const read = (at: string): boolean => {
    ws();
    if (pat[i] === "{") { i++; for (;;) { ws(); if (pat[i] === "}") { i++; return true; } const k = ident(); if (!k) return false; ws(); if (pat[i] === ":") { i++; if (!read(`${at}.${k}`)) return false; } else paths.push([k, `${at}.${k}`]); ws(); if (pat[i] === ",") { i++; continue; } ws(); if (pat[i] !== "}") return false; } }
    if (pat[i] === "[") { i++; let n = 0; for (;;) { ws(); if (pat[i] === "]") { i++; return true; } if (pat[i] === ",") { i++; n++; continue; } if (!read(`${at}[${n}]`)) return false; ws(); if (pat[i] === ",") { i++; n++; continue; } ws(); if (pat[i] !== "]") return false; } }
    const k = ident(); if (!k) return false; paths.push([k, at]); return true;
  };
  if (!read("\u0000") || (ws(), i !== pat.length) || !paths.length) return undefined;
  // the body, to where the closure ends on this line
  const b0 = m.index + m[0].length; let depth = 0, j = b0, q = "";
  for (; j < line.length; j++) {
    const ch = line[j];
    if (q) { if (ch === "\\") j++; else if (ch === q) q = ""; continue; }
    if (ch === "\"" || ch === "'" || ch === "`") q = ch;
    else if (ch === "(" || ch === "[" || ch === "{") depth++;
    else if (ch === ")" || ch === "]" || ch === "}") { if (depth === 0) break; depth--; }
    else if ((ch === "," || ch === ";") && depth === 0) break;
  }
  if (depth !== 0 || q) return undefined;
  const body = line.slice(b0, j).trimEnd(); if (!body) return undefined;
  const word = (n: string) => new RegExp(`(?<![\\w$.])${n.replace(/\$/g, "\\$")}(?![\\w$])`, "g");
  let v = obj ? "ctx" : "kv"; for (let k = 2; word(v).test(body) || paths.some(([n]) => n === v); k++) v = `${obj ? "ctx" : "kv"}${k}`;
  let out = body;
  for (const [n, p] of paths) {
    if (new RegExp(`[{,]\\s*${n.replace(/\$/g, "\\$")}\\s*[:,}]`).test(body)) return undefined;   // a record's key, or its shorthand
    out = out.replace(word(n), p.replace("\u0000", v));
  }
  return `\`(${v}${ty ? `: ${ty}` : ""}) => ${out}\` in place of \`${line.slice(m.index, b0 + body.length)}\``;
}
/** What a parse failure at `i` most likely meant, when the line reads like JavaScript, React or Solid: `[code, text]`.
 *  `src/parse.rs` `hint` is the same function. */
export function hint(src: string, i: number, msg: string): [string, string] | null {
  const rest = src.slice(i);
  const at = rest.length && !/^\s*$/.test(rest.split("\n")[0]) ? i : src.slice(0, i).trimEnd().length - 1;
  const p = Math.max(0, at);
  const lineStart = (k: number) => src.slice(0, k).lastIndexOf("\n") + 1;
  const line = src.slice(lineStart(p), (src.indexOf("\n", p) + 1 || src.length + 1) - 1).trim();
  const before = src.slice(lineStart(i), i);
  // `n++` read as `n +` and then a `+` that begins nothing: the failure is at the second sign (or `n--` read as `n - -…`, at
  // what follows); the name is the one before the operator
  const incr = (before.endsWith("+") && rest.startsWith("+")) || (before.endsWith("-") && rest.startsWith("-")) || /[A-Za-z0-9_$)\]](\+\+|--)\s*$/.test(src.slice(0, i));
  const name = /([A-Za-z_$][A-Za-z0-9_$.]*)\s*$/.exec((incr ? src.slice(0, i) : before).replace(/[-+*\/%&|?\s]+$/, ""))?.[1] ?? "x";
  if (msg.startsWith("W-2") && rest.startsWith(":=") && /=>\s*[A-Za-z_$][A-Za-z0-9_$.]*\s*$/.test(before))
    return ["REACTIVE_WRITE_IN_OWNED_SCOPE", `an arrow that writes takes a braced body, \`() => { ${name} := … }\`: an expression-bodied arrow is a pure function (SC-3)`];
  // the second review's N9 (2026-11-29): four habits of JavaScript and TypeScript whose parse error said nothing
  // 2026-11-30 (the fourth review's N4-8): a word of the language read where a value is — `let latest = 3` binds, and
  // every read of it is the form, which then has no operand (`(latest)`, `latest > 1`): said at the word
  // rx-remaining (2026-12-02): `onClick={async () => { … }}`, the first thing a Solid user types, and a `while` inside a line
  if (/(?:^|[^\w$.])async\s*$/.test(before) && /^(?:\(|[A-Za-z_$][\w$]*\s*=>)/.test(rest))
    return ["PARSE", "`async` is not written in .rx: a closure that awaits is one already — write it without the word, `() => { … }` (07 §3: a handler that writes and awaits is an action; `await` is a statement, `let v = await f(…)`)"];
  { const m = [...before.matchAll(/(?:^|[^\w$.])while\s*\(/g)].pop(); const k = m ? m.index + m[0].indexOf("while") : -1;
    if (m && [..."\"'`"].every(q => before.slice(0, k).split(q).length % 2 === 1)) return ["PARSE", whileFix(before.slice(k) + rest.slice(0, 200))]; }
  { const w = /(?:^|[^\w$.])(latest|peek|pre|use|loading|errored)\s*$/.exec(before)?.[1];
    if (w) return ["PARSE", `\`${w}\` is a word of the language — ${WORD_FORMS[w]} — so it is no name a value can be read by: call the value something else (\`${w}Value\`), where it is declared and where it is read (07 §2)`]; }
  if (msg.startsWith("expected '}'") && before.trimEnd().endsWith("switch") && rest.startsWith("("))
    return ["PARSE", "a `switch` is a statement of imperative code (a handler, an action, an effect's apply block: 07 §5); a fn's body is an expression — write the choice as one, `a.type == \"inc\" ? n + 1 : a.v`, or `if (…) { … } else { … }`"];
  if (msg === "expression" && /[A-Za-z0-9_$)\]]!$/.test(before) && /^[.[(]/.test(rest))
    return ["PARSE", "TypeScript's non-null `x!` is not written in .rx: narrow it where it is read (`if (x) { … x.f … }`, `x?.f ?? …`), or say its type in imperative code, `(x as T).f` (07 §5)"];
  if (msg.startsWith("expected ')'") && rest.startsWith("=>") && /\(\s*[[{][^()]*[\]}]\s*\)\s*$/.test(before))
    return ["PARSE", patternParamMsg(line)];
  if (msg.startsWith("loop variable") && /^[[{]/.test(rest))
    return ["PARSE", "a loop's variable is a name: `for (const t of todos) { … t.tags … }` — a pattern there would name copies of the row's parts, and a write through one would not be the row's (07 §5, 02 W-1a)"];
  if (msg.startsWith("`of`"))   // 07 §5 (2026-11-29): a C-style loop, whose `i = 0` is no write
    return ["PARSE", "a count is a loop over its steps, `for (const i of Array.from({ length: n }, (_, k) => k)) { … }`, or over what it counts — .rx has no C-style `for (…; …; …)`"];
  if (/^=(?![=>])/.test(rest) && /\b(fn|action)\s+[A-Za-z_$][\w$]*\s*\([^)]*$/.test(before))
    return ["PARSE", `a parameter has no default: give every argument at the call, and say what an absent one means in the body, \`${name} ?? …\` (E-9, AC-1f)`];
  if ((msg.startsWith("field") && rest.startsWith("[")) || /[{,]\s*\[[^\]\n]+\]\s*:/.test(line))   // R2 (2026-11-27): a computed key is a field no rule can name
    return ["PARSE", "a record's keys are names in .rx (07 §2): a key computed while it runs is a field no check can follow (paths, rows, the type) — write the one entry instead, `x[k] := v` or `guess x[k] := v` (a path write, ST-2), or build the record in a JavaScript fn"];
  if (AS_CAST.test(rest.split("\n")[0]) || (msg.startsWith("expected a declaration or markup") && AS_LINE.test(line)))
    return ["PARSE", "\`as\` is written in imperative code — a handler, an action, an effect's apply block — where TypeScript reads it (\`(e.target as HTMLInputElement).value\`); in reactive scope a value has the type it was made with — a list, a record or a literal written out takes it there too (`[\"todo\", \"done\"] as Col[]`, `as const`); for any other value give the type where the value is declared (\`source s: T := …\`, a parameter, a fn's result), or narrow it with a fn, \`fn asT(v: string): T => …\` (07 §2)"];
  // `type` is a word of .rx's, as TypeScript has it at a statement's head (`type T = …`), not a name
  if (msg.startsWith("type name") && /^=(?!=)/.test(rest))
    return ["TYPE_AS_NAME", "`type` begins a type declaration in .rx (`type T = …`), so it is no value's name: call the value something else, `kind = …` (07 §2)"];
  // markup where an expression is read: what JSX writes as an expression is a form of .rx's markup
  if (msg === "expression" && /^<[A-Za-z>]/.test(rest) && /(=>|[?:({=,]|&&|\|\|)$/.test(src.slice(0, i).trimEnd()))
    return ["MARKUP_AS_EXPRESSION", "markup is not an expression in .rx (07 §4): `c ? <b/> : <i/>` and `c && <b/>` are `{if c { <b/> } else { <i/> }}`, `xs.map((x) => <li/>)` and `<For each={xs}>` are `{for x in xs { <li/> }}`, a function a component calls to render is `{view (x) { … }}`, and an element given to a prop is a component given by name, `fallback={Spinner}`"];

  // (re-check 13's b06, 2026-12-02: `=` read where `:=` is written is no assignment of JavaScript's — the crate's `walrus`)
  const walrus = src.slice(0, i).endsWith(":");
  if (!incr && !walrus && /^=(?![=>])/.test(rest)) { const m = localWrite(src, i, before, rest); if (m) return ["ASSIGNMENT", m]; }
  if (incr || /^(\+\+|--|(\*\*|\|\||&&|\?\?|[-+*\/%])=)/.test(rest) || (!walrus && /^=(?![=>])/.test(rest))) {
    // rx-remaining (2026-12-02, B2-6): a property of the page's own objects (`document.title = …`) is no source to write with `:=`
    { const root = /^[A-Za-z_$][\w$]*/.exec(name)?.[0] ?? ""; const prop = /\.([A-Za-z_$][\w$]*)$/.exec(name)?.[1];
      if (prop && PAGE_OBJECTS.has(root) && !incr) { const v = assignedValue(rest) ?? "v"; const set = `set${prop[0].toUpperCase()}${prop.slice(1)}`, ty = TEXT_PROPS.has(prop) ? "string" : "unknown";
        return ["ASSIGNMENT", `${name} is a property of the page's own ${root}, no state of the program's, so it is not written with \`:=\` (W-1): it is set in JavaScript — a helper in a \`.js\` module of the app's own, \`export const ${set} = (v) => { ${name} = v }\` in ./page.js, with its type for TypeScript, \`export declare const ${set}: (v: ${ty}) => void\` in ./page.d.ts, imported (\`import { ${set} } from "./page.js"\`) and called in a handler or an effect's apply block, \`${set}(${v})\``]; } }
    return ["ASSIGNMENT", `a source is written with \`:=\`, as a statement in a handler or action: \`${name} := ${name} + 1\`, or \`${name} := v => v + 1\` (W-1, W-6); .rx has no \`=\`, \`+=\` or \`++\` on state${/[.[]/.test(name) ? " — where it is a property of an element or of a JavaScript object (a media element's \`currentTime\`, \`scrollTop\`, an input's \`value\`), it is no state of the program's: it is set in JavaScript — a helper in a \`.js\` module, called from here (\`export const setRate = (el, r) => { el.playbackRate = r }\`, then \`setRate($0, r)\`)" : ""}`];   // (2026-12-01, the sixth review's N6-7, a06: `$0.playbackRate = $1`) a path may be a property of an element
  }
  if (/^(export\s+)?(default\s+)?(async\s+)?function\b/.test(line))
    return ["JS_FUNCTION", "`function` is not .rx: a pure function is `fn f(x) => …`, one that writes or awaits is `action f(x) { … }`, one that renders is `component F(props) { … }`"];
  const local = /^(const|let|var)\b/.exec(line);
  // (2026-12-01, the fifth review's N5-6) in a fn's body — the innermost `{` open before the failure begins `fn f(…) {` —
  // a value computed on the way is named without a word, as an equation is
  if (local && inFnBody(src, p))
    return ["JS_LOCAL", `\`${local[1]}\` is not written in a fn's body: a value it computes on the way is named without a word, \`${/^(?:const|let|var)\s+([A-Za-z_$][\w$]*)/.exec(line)?.[1] ?? "x"} = …\`, as an equation is, and its last line is what it answers`];
  if (local)
    return ["JS_LOCAL", `\`${local[1]}\` declares a local only in a handler or action body: in a component or at a module's top level, state is \`source x := …\` and a value computed from others is an equation, \`x = …\``];
  if (/^return\b/.test(line))
    return ["JS_RETURN", "a component has no `return`: its body is declarations, then its markup"];
  const api = JS_APIS.exec(line);
  if (api)
    return ["JS_API", `\`${api[1]}\` is not .rx: state is \`source x := …\`, a value computed from others is \`x = …\`, a side effect is \`effect (x) { … }\``];
  if (msg.startsWith("expected a declaration or markup")) {
    // text written where a block holds declarations and markup (`{if c { by <a/> }}`)
    if (rest.startsWith("<") && /[^\s{}<>/=:(,][ \t]*$/.test(before))
      return ["TEXT_AT_TOP", "text is not a declaration: at a block's top level (a component's, `{if …}`'s, `{for …}`'s) text is written inside an element or a fragment, `<>by <a …/></>`, or as `{\"by \"}` (07 §4)"];
    // a call standing alone, as a JS component calls `onMount(…)` or `createEffect(…)`
    if (/^[A-Za-z_$][A-Za-z0-9_$.]*\s*\(/.test(line))
      return ["CALL_AT_TOP", callAtTop(src, line)];
  }
  return jsForm(src, p, line, rest, before, msg, name);
}
/** ASSIGNMENT (re-check 13's b06, 2026-12-02): an element or a field of a local (`let a = [...xs]` … `a[i - 1] = a[i]`), which
 *  `:=` does not write — the new list or record that has the change, bound to a name the module does not use. The crate's
 *  `local_write`. */
function localWrite(src: string, i: number, before: string, rest: string): string | null {
  const c = /([A-Za-z_$][\w$]*)((?:\[[^[\]\n]*\]|\.[A-Za-z_$][\w$]*)+)\s*$/.exec(before.trimEnd()); if (!c) return null;
  const [, base, path] = c, esc = base.replace(/\$/g, "\\$");
  if (!new RegExp(`\\blet\\s+${esc}\\s*[:=]`).test(src.slice(0, i)) || new RegExp(`\\bsource\\s+${esc}(?![\\w$])`).test(src)) return null;
  let depth = 0, end = rest.length, q = "";
  for (let k = 1; k < rest.length; k++) {
    const ch = rest[k];
    if (q) { if (ch === q) q = ""; continue; }
    if (ch === '"' || ch === "'" || ch === "`") q = ch;
    else if ("([{".includes(ch)) depth++;
    else if (")]}".includes(ch)) { if (depth === 0) { end = k; break; } depth--; }
    else if ((ch === ";" || ch === "\n") && depth === 0) { end = k; break; }
  }
  const v = rest.slice(1, end).trim(); if (!v) return null;
  const steps: [boolean, string][] = [];
  for (let k = 0; k < path.length;) {
    if (path[k] === "[") { const e = path.indexOf("]", k); steps.push([true, path.slice(k + 1, e).trim()]); k = e + 1; }
    else { let e = k + 1; while (e < path.length && path[e] !== "." && path[e] !== "[") e++; steps.push([false, path.slice(k + 1, e)]); k = e; }
  }
  const made = (obj: string, st: [boolean, string][], val: string): string => { if (!st.length) return val; const [[list, key], ...more] = st; return list ? `${obj}.with(${key}, ${made(`${obj}[${key}]`, more, val)})` : `{ ...${obj}, ${key}: ${made(`${obj}.${key}`, more, val)} }`; };
  const taken = (n: string) => new RegExp(`(?<![A-Za-z0-9_$])${n.replace(/\$/g, "\\$")}(?![A-Za-z0-9_$])`).test(src);
  let n = 2; while (taken(`${base}${n}`)) n++;
  const name = `${base}${n}`, what = steps[0][0] ? "list" : "record";
  return `${base} is a local (\`let ${base}\`), and .rx changes no list or record in place: \`:=\` writes a source, and a local is none (WRITE_TO_NON_SOURCE) — make the ${what} that has the change, \`let ${name} = ${made(base, steps, v)}\`, and read ${name} after it (\`xs.with(i, v)\` is a list with one element replaced, \`{ ...r, f: v }\` a record with one field; a list made whole, \`xs.map((x, k) => …)\`, says the same) (W-1, 07 §5)`;
}
/** CALL_AT_TOP (re-check 13's b08, 2026-12-02): a call standing alone where a block is made (`createTimer(…)`) — bound to a
 *  name, as printed, it is made once, there, whether or not the name is read. The crate's `call_at_top`. */
function callAtTop(src: string, line: string): string {
  const callee = /^[A-Za-z0-9_$.]*/.exec(line)![0], last = callee.split(".").pop() ?? "";
  const base = /^(?:create|use|make)(?=[A-Z])/.test(last) ? last.replace(/^(?:create|use|make)/, "") : last;
  let name = base ? base[0].toLowerCase() + base.slice(1) : "";
  if (!name || name === last || ["source", "effect", "action", "fn", "component", "view", "let", "if", "for", "await", "new", "type", "import", "export", "true", "false", "null"].includes(name)) name = `${name}Made`;
  const taken = (n: string) => new RegExp(`(?<![A-Za-z0-9_$/@-])${n.replace(/\$/g, "\\$")}(?![A-Za-z0-9_$/-])`).test(src);   // (a name, not a word of a module's path)
  const stem = name; for (let k = 2; taken(name); k++) name = `${stem}${k}`;
  return `a call is not a declaration (07 §2): a call made once, where the component is made — a primitive, as Solid writes \`${callee}(…)\` — is bound to a name, \`${name} = ${callee}(…)\`: a JavaScript call bound so is made once, there, whether or not ${name} is read; what runs when values change is \`effect (x) { … }\`, and a handler's statements run in \`() => { … }\``;
}
/** The page's own objects (10 SV-7f: \`@reactivescript/std/platform\`'s \`client\` values): a property of one is set in JavaScript. */
/** Re-check 15's c06 (2026-12-02): the value of \`x.p = v\` as written — to the \`;\`, the line's end or the block's \`}\`, its
 *  brackets, strings and template holes kept whole (\`\`${laps.length} laps\`\` was cut at its first \`}\`). The crate's \`assigned_value\`. */
function assignedValue(rest: string): string | undefined {
  if (!rest.startsWith("=")) return undefined;
  const st: string[] = []; let i = 1;
  for (; i < rest.length; i++) {
    const c = rest[i], top = st[st.length - 1];
    if (top === "'" || top === '"') { if (c === "\\") i++; else if (c === top) st.pop(); continue; }
    if (top === "`") { if (c === "\\") i++; else if (c === "`") st.pop(); else if (c === "$" && rest[i + 1] === "{") { st.push("${"); i++; } continue; }
    if (c === "'" || c === '"' || c === "`") { st.push(c); continue; }
    if (c === "(" || c === "[" || c === "{") { st.push(c); continue; }
    if (c === ")" || c === "]" || c === "}") { if (!st.length) break; st.pop(); continue; }
    if (!st.length && (c === ";" || c === "\n")) break;
  }
  const v = rest.slice(1, i).trim(); return v || undefined;
}
/** The page's own properties whose value is a string (\`document.title\`, \`location.hash\`): the printed helper's type. */
const TEXT_PROPS = new Set(["title", "cookie", "hash", "href", "search", "pathname", "dir", "lang"]);
const PAGE_OBJECTS = new Set(["window", "document", "navigator", "location", "history", "localStorage", "sessionStorage"]);
/** 07 §5 (2026-12-02, rx-remaining B2-3): what \`while (c) { x := e }\` is in .rx, said from the text at the \`while\`: a step
 *  repeated until a condition holds is a fn that calls itself. Where the loop is one write of one name, and its condition
 *  and step read that name alone (and numbers), the fn is printed from the loop's own text. The crate's \`while_fix\`. */
function whileFix(t: string): string {
  const m = /^while\s*\(([^(){}\n]+)\)\s*\{\s*([A-Za-z_$][\w$]*)\s*:=\s*([^;{}\n]+?)\s*;?\s*\}/.exec(t);
  const only = (v: string, x: string) => [...x.matchAll(/(?<![\w$.])[A-Za-z_$][\w$]*/g)].every(n => n[0] === v);
  const [c, v, e] = m && only(m[2], m[1]) && only(m[2], m[3]) && /[<>]/.test(m[1]) ? [m[1].trim(), m[2], m[3].trim()] : ["n < 3", "n", "n + 1"];
  return `\`while\` is not .rx (07 §5): a loop goes through what it is over, \`for (const x of xs) { … }\`, so it ends — and a run reads a source as it was when the run started, so a condition over one would not change. A step repeated until a condition holds is a fn that calls itself, at the module's top, \`fn step(${v}: number): number => ${c} ? step(${e}) : ${v}\`, and its answer written once where the loop was, \`${v} := step(${v})\``;
}
/** ref/syntax/run.mjs (re-check 10's A, 2026-12-05): a form of JavaScript or TypeScript that .rx leaves out, met in the
 *  packages' own examples, said with what .rx writes in its place — each was a bare PARSE ("declaration near …"). The
 *  crate's `js_form`, rule for rule. */
function jsForm(src: string, p: number, line: string, rest: string, before: string, msg: string, name: string): [string, string] | null {
  const prev = src.slice(0, src.slice(0, p).lastIndexOf("\n") + 1).split("\n").slice(-4).join("\n") + line;
  let m: RegExpExecArray | null;
  if ((m = /^import\s+type\s+\{\s*([A-Za-z_$][\w$]*)[^}]*\}\s*from\s*["']([^"']+)["']/.exec(line) ?? /^import\s*\{[^}]*\btype\s+([A-Za-z_$][\w$]*)[^}]*\}\s*from\s*["']([^"']+)["']/.exec(line) ?? /^import\s+type\s+(?:\*\s+as\s+)?([A-Za-z_$][\w$]*)\s+from\s*["']([^"']+)["']/.exec(line)))
    return ["PARSE", `\`import type\` is TypeScript's: a type is imported by its name, \`import { ${m[1]} } from "${m[2]}"\` — a name written only in types is not imported when the module runs (07 §1b) — or named where it is written, \`import("${m[2]}").${m[1]}\``];
  if ((m = /^export\s+(?:const|let|var)\s+([A-Za-z_$][\w$]*)/.exec(line)))
    return ["PARSE", `a module exports what it declares, written without \`const\`: \`export ${m[1]} = …\` (an equation), \`export source ${m[1]} := …\`, \`export fn ${m[1]}(…) => …\` (09 MO-1)`];
  if (/^export\s+(?:const|let|var)\s*[{[]/.test(line))
    return ["PARSE", "a module exports what it declares, each name an equation of its own: `export a = o.a` (09 MO-1)"];
  if (/^export\s+default\s+(?!\s)(?!component\b)/.test(line))   // (whole white space before the word: `\s+` gives back a space to the lookahead otherwise, ref/crate.ts --text)
    return ["PARSE", "a module's default export is its component, `export default component App() { … }`; a value is exported by its name, `export x = …` (09 MO-1c)"];
  if (/^export\s*\*/.test(line))
    return ["PARSE", "a module re-exports by name, `export { a, b } from \"./m.rx\"` (an .rx module's names); what a JavaScript module exports is imported where it is used, `import { a } from \"m\"` (09 MO-6e)"];
  if (/^(?:export\s+)?(?:default\s+)?(?:abstract\s+)?class\b/.test(line))
    return ["PARSE", "`class` is not .rx: a class is JavaScript's, written in a `.js` module and imported, `import { Store } from \"./store.js\"` — `new Store(…)` reads its row (10 SV-7a)"];
  if (/^(?:export\s+)?(?:declare\s+)?(?:const\s+)?enum\b/.test(line))
    return ["PARSE", "`enum` is not .rx: a set of values is a union of literals, `type Color = \"red\" | \"green\"` (07 §2)"];
  if (/^(?:export\s+)?(?:declare\s+)?interface\b/.test(prev.split("\n").slice(-2).join("\n")) || /(?:^|\n)\s*(?:export\s+)?interface\b/.test(prev))
    return ["PARSE", "`interface` is TypeScript's: a record type is written `type Props = { … }` (07 §2)"];
  if (/^for\s+await\b/.test(line))
    return ["PARSE", "`for await` is not .rx: what a stream gives is an async question, `x = await* s` (ST-6b), or JavaScript's to run in a `.js` module"];
  if (/^while\b/.test(line)) return ["PARSE", whileFix(src.slice(src.slice(0, p).lastIndexOf("\n") + 1).trimStart())];
  if (/^do\b/.test(line))
    return ["PARSE", "`while` is not .rx: a loop goes through what it is over, `for (const x of xs) { … }`, or over its steps, `for (const i of Array.from({ length: n }, (_, k) => k)) { … }` (07 §5)"];
  if (/^(?:break|continue)\b|^[A-Za-z_$][\w$]*\s*:\s*(?:for|while|do)\b/.test(line))
    return ["PARSE", "`break` and a loop's label are not .rx: a loop goes through its whole list — loop over the part it needs, `xs.slice(0, n)`, `xs.filter(…)`, or leave the handler with `return` (07 §5)"];
  if (/(?:^|[\s(=,:{])function\b\s*\*?\s*[A-Za-z_$]*\s*\(/.test(prev))
    return ["JS_FUNCTION", "`function` is not .rx: a pure function is `fn f(x) => …`, one that writes or awaits is `action f(x) { … }`, one that renders is `component F(props) { … }`, and a function given to another is a closure, `(x) => …`"];
  if (/[{,]\s*(?:get|set|async)\s+[A-Za-z_$][\w$]*\s*\(|[{,]\s*(?!(?:if|for|while|switch|catch|function)\b)[A-Za-z_$][\w$]*\s*\([^()]*\)\s*\{/.test(line))
    return ["PARSE", "a record's fields are values in .rx: a function is a closure in a field, `{ m: () => … }`; a getter is JavaScript's to write (a helper in a `.js` module that makes the record, `({ get size() { … } })`) (07 §2)"];
  if (msg.startsWith("expression") && rest.startsWith(","))
    return ["PARSE", "`a, b` — the comma operator — is not .rx: write each as a statement of its own, `a(); b()` (07 §5)"];
  if (/\?\.$/.test(before) && rest.startsWith("(") || rest.startsWith("?.(") || /\?\.\(/.test(line))
    return ["PARSE", "`f?.()` is not .rx: call it where it is there, `if (f) { f() }` (07 §3)"];
  if (/[A-Za-z0-9_$)\]]!$/.test(before.trimEnd()) && /^(\s|;|\)|,|\}|\]|$)/.test(rest))
    return ["PARSE", "TypeScript's non-null `x!` is not written in .rx: narrow it where it is read (`if (x) { … x.f … }`, `x?.f ?? …`), or say its type in imperative code, `(x as T).f` (07 §5)"];
  if (/\(\s*[[{][^()]*[\]}]\s*(?:,[^()]*)?\)\s*=>/.test(line))
    return ["PARSE", patternParamMsg(line)];
  if (/\(\s*(?:[A-Za-z_$][\w$]*\s*,\s*)*\.\.\.[A-Za-z_$][\w$]*\s*\)\s*=>/.test(line))
    return ["PARSE", "a closure's parameters are names, one for each argument, `(a, b) => …` — a rest parameter is JavaScript's (07 §3)"];
  if (/(?:\?\?|\|\||&&)=/.test(line))
    return ["ASSIGNMENT", `a source is written with \`:=\`, as a statement in a handler or action: \`${name} := ${name} ?? v\` (W-1, W-6); .rx has no \`??=\`, \`||=\` or \`&&=\``];
  if (/\[\s*,/.test(line))
    return ["PARSE", "a list has no holes in .rx: write what is skipped, `[undefined, cleanup]`, or read a part by its index, `xs[1]` (07 §3)"];
  if (/^import\b[^;]*\bwith\s*\{/.test(line))
    return ["PARSE", "an import has no attributes in .rx: `import data from \"./data.json\"` — the bundler reads a JSON module by its name (07 §1)"];
  if (msg.startsWith("expected a declaration or markup") || msg.startsWith("declaration")) {
    if (/^[A-Za-z_$][\w$.[\]"']*\s*(?:[-+*\/%]|\*\*|\?\?|\|\||&&)?=(?:[^=>]|$)/.test(line))
      return ["ASSIGNMENT", `a source is written with \`:=\`, as a statement in a handler or action: \`${/^[A-Za-z_$][\w$.]*/.exec(line)?.[0] ?? "x"} := …\` (W-1); a module's top level and a component's body hold declarations, not statements (07 §2)`];
    if (/^(?:if|try|for|switch|throw|await)\b/.test(line) || (msg.startsWith("declaration after markup") && /(?:^|\n)\s*(?:if|try|for|switch|throw|await)\b/.test(prev)))
      return ["PARSE", "a module's top level and a component's body hold declarations, not statements: a value is an equation, `x = await f()`, what follows values runs in `effect (x) { … }`, and what an event does in a handler, `() => { … }` (07 §2)"];
    if (/^</.test(line) && /;$/.test(line))
      return ["PARSE", "markup is written without `;`, as the view of a component — `export default component App() { <… /> }` (09 MO-1c, 07 §4)"];
    if (/^(?:[A-Za-z_$][\w$.]*|"[^"]*"|'[^']*')\s*;?$/.test(line))
      return ["PARSE", "a value on its own is no declaration: name it, `x = …` (an equation), or show it where the view is, `<p>{…}</p>` (07 §2)"];
  }
  return null;
}
/** The forms the words of N4-8's hint begin (`hint`). The crate's `word_form`. */
const WORD_FORMS: Record<string, string> = { latest: "`latest x` reads x's newest value (R-12)", peek: "`peek x` reads x without depending on it (E-5)", pre: "`pre x` is x's value before its last change (C-2)", use: "`use c` reads a provision (O-4)", loading: "`{loading fallback { … } { … }}` is a region (R-7)", errored: "`{errored fallback(e) { … } { … }}` is a region (R-f-7)" };
let viewAt = 0;
/** The offset where a program's view begins (after its last declaration) — for tools that edit programs. */
export function viewStart(src: string): number { parseProgram(src); return viewAt; }

/** The text as the parser reads it (11 CP-8h): each lone `\r` is a line end, read as `\n` — one unit for one, so an index
 *  into it is an index into the text as given, and a file with lone `\r` line ends parses as the same file with `\n` ones.
 *  `\r\n` is kept (`\r` is white space before the `\n`). The crate's `line_ends`. */
export function lineEnds(src: string): string { return src.includes("\r") ? src.replace(/\r(?!\n)/g, "\n") : src; }
/** A line terminator as JavaScript has them (where a `//` comment ends). */
const jsLineEnd = (c: string) => c === "\n" || c === "\r" || c === " " || c === " ";

export class Cursor {
  i = 0;
  rows = false;                        // a declaration file's rows: a type's text there holds the row's words (`Promise<T> rejects(E)`), read off it after, so it is not held to typeTextError
  typeScope = new Set<string>();       // MO-8x: the type parameters of the row being read, which no alias of the file is
  pendingStmts: Stmt[] = [];
  stmtDepth = 0;                       // 07 §2 (2026-11-29): inside a statement block of imperative scope (> 0), where `e as T` is written
  parened = new WeakSet<Expr>();       // 07 §3: the expressions written in parentheses — `(a || b) ?? c` and `(-a) ** b` are JavaScript's, `a || b ?? c` and `-a ** b` refused as it refuses them           // a destructuring `let` (07 §5) is several statements: the rest of them, after the first
  imported = new Set<string>();        // the names this module imports so far (a hook's pair is a habit only when it is not one of them)
  temps = 0;                           // `$$n`: the bound value of a destructuring whose right side is not a name (RG-4b)
  src: string;
  lineAt: number[];                    // each character's line: a line is asked for at every statement, and is not counted from the top
  // a line ends at `\n`, `\r\n` or a lone `\r`, as a position counts lines (CP-8h, LSP's); a leading byte-order mark is
  // passed over: no node starts in it
  constructor(src: string) {
    this.src = src; let n = 1; this.i = src.charCodeAt(0) === 0xfeff ? 1 : 0;
    this.lineAt = Array.from({ length: src.length + 1 }, (_, i) => src[i - 1] === "\n" || (src[i - 1] === "\r" && src[i] !== "\n") ? ++n : n);
  }
  get line() { return this.lineAt[Math.min(this.i, this.src.length)]; }
  eof() { return this.i >= this.src.length; }
  peek(n = 0) { return this.src[this.i + n] ?? ""; }
  ws(newlines = true) {
    for (;;) {
      const c = this.peek();
      // U+2028 and U+2029 end a line comment as JavaScript's line ends do, and are passed over as `\n` is (CP-8h)
      if (c === " " || c === "\t" || c === "\r" || (newlines && (c === "\n" || c === " " || c === " "))) this.i++;
      else if (c === "/" && this.peek(1) === "/") { while (!this.eof() && !jsLineEnd(this.peek())) this.i++; }
      else if (c === "/" && this.peek(1) === "*") { const j = this.src.indexOf("*/", this.i + 2); this.i = j < 0 ? this.src.length : j + 2; }
      else break;
    }
  }
  startsWith(s: string) { return this.src.startsWith(s, this.i); }
  eat(s: string) { if (this.startsWith(s)) { this.i += s.length; return true; } return false; }
  expect(s: string) { if (!this.eat(s)) this.fail(`expected '${s}'`); }
  /** Every loop of the parser that reads parts one after another (statements, declarations, a case's statements) reads
   *  something on each turn, or stops: a turn that read nothing is a parse error where it stands (the fourth review's N4-2:
   *  the crate's editor parse read the empty statement before `=` in `switch (n) { case 2: n = 3 }` for ever). The crate's
   *  `Cursor::progress`. */
  progress(at: number, what: string) { if (this.i === at) this.fail(what); }
  fail(msg: string): never {
    const h = hint(this.src, this.i, msg);
    const near = [...this.src.slice(this.i, this.i + 40)].slice(0, 20).join("").split("\n")[0];
    const e = new ParseError(`line ${this.line}: ${msg} ${near.trim() ? `near '${near}'` : "at the end of the line"}${h ? ` — ${h[1]}` : ""}`);
    if (h) e.code = h[0]; e.at = this.i;
    throw e;
  }
  /** The names bound so far, in any scope. `known`: those of the whole module, on the second parse (`parseProgram`). */
  names = new Set<string>(["props", "true", "false", "null", "undefined", ...NAMES.keys()]);
  known?: Set<string>;
  typeArgs = false;                                                      // a call was read with type arguments
  formCalls: [string, number, boolean][] = [];                           // `peek(`, `latest x`, … : each use of a form's word, and whether it is written as a call
  /** A name that is bound. */
  bound(what: string): string { return this.binds(this.ident() ?? this.fail(what)); }
  binds(n: string): string { this.names.add(n); return n; }
  form(w: string): boolean { if (!this.keyword(w)) return false; this.formCalls.push([w, this.i - w.length, this.peek() === "("]); return true; }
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

/** The index past the bracket that closes the one at `i`, in a type's text. */
export function closes(src: string, i: number): number | undefined {
  for (let depth = 0; i < src.length;) { depth += nests(src, i); i = tokenEnd(src, i); if (depth === 0) return i; }
  return undefined;
}
/** The index past the token at `i` of a type's text: a string or a template literal (to the end of its line when it is not
 *  closed there), a comment, `=>`, or one character. Every reader of a type's text steps by it. */
function tokenEnd(s: string, i: number): number {
  const ch = s[i], eol = () => { const j = s.indexOf("\n", i); return j < 0 ? s.length : j; };
  if (ch === '"' || ch === "'" || ch === "`") return quotedEnd(s, i, [], true) ?? eol();
  if (s.startsWith("//", i)) { let j = i; while (j < s.length && !jsLineEnd(s[j])) j++; return j; }
  if (s.startsWith("/*", i)) { const j = s.indexOf("*/", i + 2); return j < 0 ? s.length : j + 2; }
  return s.startsWith("=>", i) ? i + 2 : i + 1;
}
/** How the token at `i` changes the depth. */
function nests(s: string, i: number): number { return "([{<".includes(s[i]) ? 1 : ")]}>".includes(s[i]) ? -1 : 0; }
/** A TypeScript type, kept as text: balanced up to a depth-0 stop (`=`, `:=`, `,`, `)`, `=>`, `{` when `braceStops`). 07 §2. */
/** A type's text, up to where the declaration goes on. `=>` inside brackets is a function type, as it is anywhere in a
 *  type alias (`arrows`); elsewhere at the top it starts a body (`fn f(): T => …`). */
function parseType(c: Cursor, braceStops = false, arrows = false): string {
  const start = c.i; let depth = 0;
  while (!c.eof()) {
    const ch = c.peek();
    // a result's own record or function type, where a type begins: `fn f(): { a: number } { … }`, `fn f(): (x: T) => U => …`
    if (braceStops && depth === 0 && (ch === "{" || ch === "(") && /(^|[|&]|=>)\s*$/.test(c.src.slice(start, c.i))) {
      const end = closes(c.src, c.i);
      if (end !== undefined && ch === "{") { c.i = end; continue; }
      const arrow = end === undefined ? null : /^[ \t]*=>[ \t]*/.exec(c.src.slice(end));
      if (arrow && /^\s*($|(\.\.\.\s*)?[A-Za-z_$][\w$]*\s*\??\s*:)/.test(c.src.slice(c.i + 1, end! - 1))) { c.i = end! + arrow[0].length; continue; }
    }
    if (depth === 0 && (c.startsWith("//") || (c.startsWith("=>") && !arrows) || c.startsWith(":=") || (ch === "=" && !c.startsWith("=>")) || ch === "," || ch === ")" || ch === ";" || ch === "\n" || (braceStops && ch === "{"))) break;
    depth += nests(c.src, c.i); c.i = tokenEnd(c.src, c.i);
  }
  const t = c.src.slice(start, c.i).trim(); if (!t) c.fail("type");
  const bad = c.rows ? undefined : typeTextError(t);
  if (bad) { c.i = start + (c.src.slice(start, c.i).length - c.src.slice(start, c.i).trimStart().length) + bad[0]; c.fail(bad[1]); }
  return t;
}
/** 07 §2 (2026-11-29): what no type can hold — an operator of values, or a `:` at the type's top level that no `?` began (a
 *  parameter list missing its comma). The offset of the token refused, and why; the crate's parse.rs `type_text_error`. */
function typeTextError(t: string): [number, string] | undefined {
  const word = (ch: string) => /[A-Za-z0-9_$]/.test(ch) || ch.charCodeAt(0) >= 0x80;
  let i = 0, depth = 0, asked = 0; let lastWord: number | undefined;
  while (i < t.length) {
    const ch = t[i];
    if (/\s/.test(ch) && ch.charCodeAt(0) < 0x80) { i++; continue; }
    if (ch === "/" && (t[i + 1] === "/" || t[i + 1] === "*")) { i = tokenEnd(t, i); continue; }
    if (word(ch)) { const w0 = i; while (i < t.length && word(t[i])) i++; if (depth === 0) lastWord = w0; continue; }
    if (ch !== '"' && ch !== "'" && ch !== "`") {
      const op = ["===", "!==", "??", "&&", "||", "==", "!=", "<<", "**"].find(o => t.startsWith(o, i));
      const next = t.slice(i + 1).trimStart();
      const signed = (ch === "+" || ch === "-") && (/^[0-9]/.test(next) || next.startsWith("readonly") || next.startsWith("?"));
      const one = "!*/%^~@#".includes(ch) || ((ch === "+" || ch === "-") && !signed) ? ch : undefined;
      if (op ?? one) return [i, `type: \`${op ?? one}\` is an operator of values, and no part of a type — a union is \`A | B\`, an intersection \`A & B\`, a choice \`T extends U ? A : B\` (types are TypeScript's, 07 §2)`];
      if ("([{<".includes(ch)) depth++;
      else if (")]}>".includes(ch)) depth--;
      else if (ch === "?" && depth === 0) asked++;
      else if (ch === ":" && depth === 0) {
        if (asked > 0) asked--;
        else { const at = lastWord ?? i; return [at, `type: \`${t.slice(0, i).trim()}\` — a \`:\` outside braces, as a parameter or a field is written: a \`,\` missing before \`${t.slice(at, i).trim()}\`?`]; }
      }
    }
    i = tokenEnd(t, i);
  }
  return undefined;
}
/** `x: T key k = …` (ST-4): the type ends where the key begins (found by the type layer: the key was read as type text). */
function splitKey(type: string | undefined): { type?: string; key?: string } { const m = type ? /^([\s\S]*?)\s+key\s+([A-Za-z_$][\w$]*)$/.exec(type) : null; return m ? { type: m[1], key: m[2] } : { type }; }
function optType(c: Cursor, braceStops = false): string | undefined { c.ws(false); if (c.peek() === ":" && c.peek(1) !== "=") { c.i++; c.ws(); return parseType(c, braceStops, !braceStops); } return undefined; }

/** R-f: `A | B` — error class names. `Error` (or TS's `unknown`/`any`) is every failure: undefined. */
export function parseClasses(c: Cursor): string[] | undefined {
  const out: string[] = [];
  for (;;) { c.ws(); out.push(c.ident() ?? c.fail("error class")); c.ws(false); if (c.peek() === "|" && c.peek(1) !== "|") { c.i++; continue; } break; }
  return out.some(n => n === "Error" || n === "unknown" || n === "any") ? undefined : out;
}

const KEYWORDS = new Set(["source", "effect", "component", "ref", "await", "latest", "loading", "errored", "fallback", "deferred", "action", "guess", "refresh", "affects", "if", "else", "pre", "peek", "fn", "let", "for", "in", "true", "false", "undefined", "null", "provide", "context", "use", "import", "export", "pure", "return", "type", "interface", "try", "catch", "finally", "throw", "portal"]);

export function parseProgram(src: string): Program {
  src = lineEnds(src);
  const c = new Cursor(src);
  let p: Program | undefined;
  try { p = program(c); } catch (e) { if (!c.typeArgs) throw e; }
  if (p && !c.typeArgs) { SOURCES.set(p, src); return namespaces(p); }
  const again = new Cursor(src); again.known = c.names; const q = program(again); SOURCES.set(q, src); return namespaces(q);   // 07 §3: what `f<a>(b)` is depends on what the module binds
}
/** MO-6d: a namespace import, `import * as Select from "m"`, is the named imports of the members the module names: each
 *  `Select.Item` — a tag's first part, or a type's in a type's text — is the name `Select$Item`, imported as `Item`. The
 *  namespace itself is no value. Every runner reads the program so. */
const TYPE_TEXTS = new Set(["type", "ptypes", "ret", "targs", "propsType", "tparams", "text"]);
export function namespaces(p: Program): Program {
  const nss = p.decls.filter((d): d is Extract<Decl, { k: "import" }> => d.k === "import" && !!d.ns); if (!nss.length) return p;
  const found = new Map(nss.map(d => [d.ns!, new Set<string>()]));
  const inType = (t: string): string => { for (const [ns, set] of found) t = t.replace(new RegExp(`(^|[^\\w$.])${ns.replace(/\$/g, "\\$")}\\.([A-Za-z_$][\\w$]*)`, "g"), (_m, pre: string, n: string) => { set.add(n); return `${pre}${ns}$${n}`; }); return t; };
  const walk = (x: unknown): void => {
    if (!x || typeof x !== "object") return;
    if (Array.isArray(x)) { x.forEach(walk); return; }
    const o = x as Record<string, unknown>;
    if (o.k === "el" && typeof o.tag === "string") { const i = o.tag.indexOf("."), set = i > 0 ? found.get(o.tag.slice(0, i)) : undefined; if (set) { const rest = o.tag.slice(i + 1), j = rest.indexOf("."), n = j < 0 ? rest : rest.slice(0, j); set.add(n); o.tag = `${o.tag.slice(0, i)}$${rest}`; } }
    for (const [k, v] of Object.entries(o)) {
      if (TYPE_TEXTS.has(k) && (k !== "text" || o.k === "typedecl")) { if (typeof v === "string") o[k] = inType(v); else if (Array.isArray(v)) o[k] = v.map(t => typeof t === "string" ? inType(t) : t); }
      else if (k !== "k") walk(v);
    }
  };
  walk(p.decls); walk(p.view);
  for (const d of nss) d.names = [...found.get(d.ns!)!].sort().map(n => ({ name: n, alias: `${d.ns}$${n}` }));
  return p;
}
function program(c: Cursor): Program {
  const decls: Decl[] = [];
  c.ws();
  while (!c.eof() && looksLikeDecl(c)) { const at = c.i; decls.push(...parseDecls1(c)); c.ws(); c.eat(";"); c.ws(); c.progress(at, "declaration"); }
  viewAt = c.i;
  const view = parseMarkup(c, null);
  c.ws();
  if (!c.eof()) c.fail("expected a declaration or markup");
  // a word that begins an expression reads as its form wherever it is mentioned: `peek(x)` is `peek e`, and a binding of the name would be passed over without a word
  // 09 MO-1d; 2026-11-30 (the fourth review's N4-8): every use of the form, called or not — `let latest = 3; v := latest + 1`
  // was `latest (+1)`, 1, in silence
  for (const [w, at, call] of c.formCalls) if (c.names.has(w)) { c.i = at; c.fail(call ? `\`${w}(…)\` is the form \`${w} e\`, and not a call of the ${w} this module binds: use another name (an import's, \`import { ${w} as … }\`)` : `\`${w}\` is read here as the form \`${w} e\`, what follows being its operand (\`${w} + 1\` is \`${w} (+1)\`), and not as the ${w} this module binds: give the binding another name (\`${w}Value\`; an import's, \`import { ${w} as … }\`) (09 MO-1d)`); }
  const dflt = decls.filter(d => d.k === "component" && d.isDefault);
  if (dflt.length > 1) c.fail("two default components: a module has one entry");
  if (view.length === 0 && dflt.length) return { decls, view: [spanned({ k: "el", tag: (dflt[0] as { name: string }).name, attrs: [], children: [], line: dflt[0].line }, dflt[0])] };   // MO-1c: the mounted view is the default component, applied
  return { decls, view, legacyView: view.length > 0 };
}

/** MO-8: a declaration file (`api.d.rx`) for a JS module — what each export is, in rows: `export pure fn f(a) rejects(A | B)`,
 *  `export fn g(a)` (io: dirty is the default, R-io-4), `export error NotFound` (a JS class that is an error class), `export type T`. */
/** MO-8l: a declaration the tooling drafted. */
export const isGenerated = (declaration: string): boolean => /(^|\/)node_modules\/\.rx-types\//.test(declaration);
/** MO-8l, MO-8y: whether the row `declaration` has for `name` is a generated draft's — the file is one, or it is a project's
 *  declaration read over one (`drafted`: from which of its rows on they are the draft's) and leaves the export to it (a
 *  name with no row is the draft's to leave unsaid). */
export function rowDrafted(declaration: string, name: string, rows: JsDecl[] | undefined, drafted: Map<string, number> | undefined): boolean {
  if (isGenerated(declaration)) return true;
  const n = drafted?.get(declaration); if (n === undefined) return false;
  const i = rows?.findIndex(y => y.name === name) ?? -1;
  return i < 0 || i >= n;
}
/** MO-10a: whether an import of this row is a primitive the checker binds (`instantiates`). MO-8l: of a draft, an import
 *  that says `pure` is read as with no declaration, where the row has no part only a primitive has (a `ref`, a draft, a
 *  component it makes) to read. */
export function instance(x: JsDecl, drafted: boolean, importPure: boolean): boolean {
  if (x.kind !== "fn" || !x.instantiates) return false;
  return !(importPure && drafted) || !!x.refs?.some(Boolean) || shapeHasRef(x.shape) || x.shape === "comp" || !!x.partDrafts || !!x.held || !!x.waits;
}
export type JsDecl =
  | { kind: "fn"; name: string; pure: boolean; /** MO-15f: \`export reads fn\` — writes nothing, reads what may change; and why, where rx-declare said (\`//@ reads: …\` above the row) */ reads?: true; readsWhy?: string; /** MO-8l: the row says so itself — the word, or a context read — and not its types alone */ makes?: true; params: string[]; draftArgs?: number[]; rejects?: string[]; line: number; side?: "server" | "client"; ptypes?: (string | undefined)[]; ret?: string; /** MO-10b: `ret` with each `io` before a function part left where it stood */ retIo?: string; refs?: boolean[]; shape?: Shape; instantiates?: boolean; uses?: string[]; provides?: string[]; tparams?: string;  nests?: { kids: string; inside: string }; renders?: string; held?: [string, boolean, string[]][]; /** MO-8y: the functions of the result an `extend` row marks `io`, where the row names the result's type and does not write it out */ ioParts?: string[]; waits?: [boolean, string[]]; cbs?: ([boolean, string[]] | null)[]; /** C-3 (2026-12-01, the sixth review's N6-1): `listener(target[, type])` — the callback's parameter, the field of it where the callback is one, and the indices of `target` and of `type` */ listens?: [number, string | null, number, number | undefined][]; opts?: boolean[]; drafts?: [number, number[]][]; /** N7-3: the fields of an options record whose callbacks are given a library's draft */ fieldDrafts?: [number, string, number[]][]; partDrafts?: Record<string, [number, number[]][]>; /** SV-7a (2026-12-03): a class's row, \`export class C(…)\` — its constructor's */ ctor?: true }   // drafts, partDrafts: MO-10i   // opts: MO-8e, parameters a caller may leave out   // side: 12 SF-5; types: text, for TY (types/), `ref` taken out; MO-10: refs (ref parameters), shape (what its result is), instantiates (written, or inferred from a ref)
  | { kind: "error"; name: string; line: number; fields?: string[] }   // fields: SV-5a, what of an instance is sent (`export error HttpError(status, code?)`; `code?`: it may be absent)
  | { kind: "type"; name: string; line: number; text?: string }
  | { kind: "comp"; name: string; line: number; props: JsProp[]; fails: string[]; content?: ContentShape; uses?: string[]; provides?: string[]; tparams?: string; propsType?: string }   // propsType: MO-8o, the props are a type the library declares, and the record after `&` its fields that carry words   // tparams: MO-8d, a generic component's (`component Select<Option>(…)`)   // MO-11a: a Solid component
  | { kind: "context"; name: string; line: number; from?: string; resolved?: string }   // from: MO-12e, the context is another module's (`export context router from "@tanstack/solid-router"`); resolved: that module's declaration file (the loader's)
  | { kind: "import"; names: { name: string; alias: string }[]; from: string; line: number; span: [number, number] }   // MO-14a: a host declaration's import of the `.rx` components the host renders — or, from a JS module, of the host's own components an `.rx` component applies (MO-14f); span: the row's text
  | { kind: "host"; line: number; provides?: string[]; nests?: { kids: string; inside: string }; span: [number, number, number] }   // MO-14b: the view a JS host makes — `export default component provides(c) nests(children in component) = <tree>`; span: the row's start, its tree's start and end
  | { kind: "value"; name: string; line: number; type?: string; side?: "client" };   // MO-8g; SF-5d: `export client const window: Window`, a value only the browser has: a value the module exports (`export const pageSearch: Schema`)   // MO-12a: a JS context (Solid's createContext), named by uses(…) and provides(…)
/** MO-11a: a declared JS component's prop — its TypeScript type, what the component discharges for it, and whether it takes a
 *  component value (MO-11c: its type is `Component`). */
export type JsProp = { name: string; optional: boolean; type?: string; catches?: string[] | "*"; component: boolean; components?: boolean; render?: boolean; callback?: boolean; pure?: boolean; pureWord?: boolean; view?: boolean };   // components: MO-11c (2026-11-24), its type holds a `Component` inside a record or an array (`builtins: { Heading?: Component }`): each component in the literal given to it is applied there   // view: MO-11t, it takes a view (typed `View`, not `children`): a component given to it by name is applied there   // render: MO-11k, a function giving a View; callback: MO-10g, any other function
// ---- MO-8x (2026-11-28): the file's own type aliases, followed wherever a row's type is read ----------------------------
// An `export type N<P = D> = body` of a declaration file is a shorter spelling of its body: every row's type text is read
// with each reference to one written out in its place (its type arguments put in for its parameters), before any reader
// sees it. compiler/src/parse.rs `collect_aliases`, `expand_aliases`.
export type Aliases = Map<string, { params: [string, string | undefined][]; body: string }>;
const ALIAS_LIMIT = 1 << 20;
const ALIAS_WORD = /(?:^|[^A-Za-z0-9_$.])(?:(?:handler|draft|ref|io|pending)\s+[A-Za-z_$({\["'`]|(?:fails|catches)\([^()]*\)\s*[A-Za-z_$({\["'`])/;   // a word only as a row reads it: `fails(A) T`, followed by a type — not a method, `{ fails(): number }`
const wordCh = (ch: string | undefined) => !!ch && /[A-Za-z0-9_$]/.test(ch);
/** The token before a place in a type's text (it ends `before`): "" at the start, `=>`, a word, or one character. */
function tokenBefore(before: string): string {
  const t = before.trimEnd(); if (!t) return ""; if (t.endsWith("=>")) return "=>";
  let k = t.length; while (k > 0 && wordCh(t[k - 1])) k--;
  return k < t.length ? t.slice(k) : t[t.length - 1];
}
/** The token a place in a type's text is followed by (`after` starts there): "" at the end, `=>`, a word, or one character. */
function tokenAfter(after: string): string {
  const t = after.trimStart(); if (!t) return ""; if (t.startsWith("=>")) return "=>";
  let k = 0; while (k < t.length && wordCh(t[k])) k++;
  return k > 0 ? t.slice(0, k) : t[0];
}
/** What binds a type's text at its top: how it is put where a reference stood. */
function binds(t0: string): "fn" | "cond" | "union" | "inter" | "prefix" | "atom" {
  const t = t0.trim(); let depth = 0, arrow = false, cond = false, union = false, inter = false;
  for (let i = 0; i < t.length;) {
    if (depth === 0) {
      if (t.startsWith("=>", i)) arrow = true;
      else if (t[i] === "|") union = true;
      else if (t[i] === "&") inter = true;
      else if (t[i] === "?") cond = true;
      else if (wordCh(t[i]) && (i === 0 || !wordCh(t[i - 1]))) { let j = i; while (j < t.length && wordCh(t[j])) j++; if (t.slice(i, j) === "extends") cond = true; i = j; continue; }
    }
    depth += nests(t, i); i = tokenEnd(t, i);
  }
  const first = tokenAfter(t);
  return arrow || first === "new" || first === "abstract" ? "fn" : cond ? "cond" : union ? "union" : inter ? "inter" : ["keyof", "typeof", "unique", "readonly", "infer", "asserts"].includes(first) ? "prefix" : "atom";
}
const OPEN = new Set(["", ":", ",", "(", "<", "[", "{", ";", "=", "=>", "handler", "pure", "io", "ref", "pending"]);
const CLOSE = new Set(["", ",", ";", ")", ">", "]", "}", "="]);
/** Whether `x`, put where a reference stood between `before` and `after`, is written in parentheses: only where it would
 *  otherwise bind to what is around it. */
function needsParens(x: string, before: string, after: string): boolean {
  const k = binds(x); if (k === "atom") return false;
  const p = tokenBefore(before), n = tokenAfter(after), open = OPEN.has(p), close = CLOSE.has(n);
  if (open && close) return false;
  if (k === "union") return !((open || p === "|") && (close || n === "|"));
  if (k === "inter" || k === "prefix") return !((open || p === "|" || p === "&") && (close || n === "|" || n === "&"));
  return true;
}
/** Whether a name at this place is no reference to a type: a field's or parameter's name, a method's, a member of a
 *  qualified name, or what `typeof` and `infer` take. */
function notAReference(before: string, after: string): boolean {
  const b = before.trimEnd(), a = after.trimStart();
  return (b.endsWith(".") && !b.endsWith("...")) || ["typeof", "infer"].includes(tokenBefore(before)) || (a.startsWith(":") && !b.endsWith("?")) || a.startsWith("?:") || a.startsWith("?(") || a.startsWith("(");
}
function rewriteNames(t: string, put: (w: string, before: string, t: string, j: number, inside: boolean) => [string, number] | undefined): string {
  let out = "", i = 0, kept = 0, depth = 0, branch = false;
  while (i < t.length) {
    if (!/[A-Za-z_$]/.test(t[i]) || (i > 0 && wordCh(t[i - 1]))) { branch ||= depth === 0 && t[i] === "?"; depth += nests(t, i); i = tokenEnd(t, i); continue; }
    let j = i; while (j < t.length && wordCh(t[j])) j++;
    if (!notAReference(t.slice(0, i), t.slice(j))) {
      const r = put(t.slice(i, j), t.slice(0, i), t, j, depth > 0 || branch);
      if (r) { out += t.slice(kept, i) + r[0]; if (out.length > ALIAS_LIMIT) throw new Error("it expands past 1 MB (MO-8x)"); kept = i = r[1]; continue; }
    }
    i = j;
  }
  return out + t.slice(kept);
}
/** MO-8x (2026-11-28): the type names a type's text binds itself — a generic function's or method's `<T>(…)`, `infer U`, a
 *  mapped type's `[K in …]` —, which are no alias's there, nor an alias's parameter. Read for the whole text: a name bound
 *  anywhere in it is left as it is everywhere in it. */
function boundNames(t: string): Set<string> {
  const out = new Set<string>();
  for (const m of t.matchAll(/\binfer\s+([A-Za-z_$][\w$]*)/g)) out.add(m[1]);
  for (const m of t.matchAll(/\[\s*([A-Za-z_$][\w$]*)\s+in\b/g)) out.add(m[1]);
  const open: number[] = [];   // one pass: each \`<\` with the \`>\` that closes it, and what follows
  for (let i = 0; i < t.length;) {
    const e = tokenEnd(t, i);
    if (t[i] === "<") open.push(i);
    else if (t[i] === ">") { const o = open.pop(); let k = e; while (k < t.length && " \t\r\n".includes(t[k])) k++; if (o !== undefined && t[k] === "(") for (const [p] of aliasParams(t.slice(o, e))) out.add(p); }
    i = e;
  }
  return out;
}
const putParams = (body: string, vals: [string, string][]) => { const own = boundNames(body); return rewriteNames(body, (w, before, t, j) => { const v = own.has(w) ? undefined : vals.find(([p]) => p === w)?.[1]; return v === undefined ? undefined : [needsParens(v, before, t.slice(j)) ? `(${v})` : v, j]; }); };
const plural = (n: number) => n === 1 ? "" : "s";
function expandIn(t: string, al: Aliases, stack: string[], scope: Set<string> = new Set()): string {
  const own = boundNames(t);
  return rewriteNames(t, (w, before, t, j, inside) => {
    const a = own.has(w) || scope.has(w) ? undefined : al.get(w); if (!a) return undefined;
    const gap = t.slice(j).length - t.slice(j).trimStart().length;
    let args: string | undefined, end = j;
    if (t.startsWith("<", j + gap)) { const e = closes(t, j + gap); if (e === undefined) throw new Error(`${w}<…: its type arguments are not closed (MO-8x)`); args = t.slice(j + gap + 1, e - 1); end = e; }
    if (t.slice(end).trimStart().startsWith("(")) return undefined;   // a method's name
    if (stack.includes(w) && (inside || tokenAfter(t.slice(end)) === "[")) return undefined;   // `children?: RouteDefinition[]`: what TypeScript defers — it stays its name
    if (stack.includes(w)) throw new Error(`${w} names itself: ${stack.join(" → ")} → ${w} with nothing between to defer it (a record's field, a list's element, a function's part, a type argument, a conditional's branch): written out, it has no end (MO-8x)`);
    if (stack.length > 64) throw new Error(`${w}: aliases nested deeper than 64 (MO-8x)`);
    const given = args === undefined ? [] : splitTop(args, ",").map(x => expandIn(x.trim(), al, stack, new Set([...scope, ...own])));
    if (given.length > a.params.length) throw new Error(`${w} takes ${a.params.length} type argument${plural(a.params.length)}, and is given ${given.length} (MO-8x)`);
    const vals: [string, string][] = [];
    a.params.forEach(([p, d], k) => {
      if (k < given.length) vals.push([p, given[k]]);
      else if (d !== undefined) vals.push([p, putParams(d, vals)]);
      else throw new Error(`${w} is given ${given.length} type argument${plural(given.length)}: its parameter ${p} has no default (MO-8x)`);
    });
    const body = putParams(a.body, vals);
    stack.push(w); const x = expandIn(body, al, stack); stack.pop();
    return [needsParens(x, before, t.slice(end)) ? `(${x})` : x, end];
  });
}
/** A row's type text with every reference to an alias of the file written out. */
export function expandAliases(t: string, al: Aliases, scope: Set<string> = new Set()): string { return al.size ? expandIn(t, al, [], scope) : t; }
function expanded(c: Cursor, al: Aliases, t: string): string { if (!al.size) return t; try { return expandAliases(t, al, c.typeScope); } catch (e) { return c.fail((e as Error).message); } }
/** `<S = {}, const T extends X = Y>`: each parameter's name and its default. */
function aliasParams(tp: string): [string, string | undefined][] {
  return splitTop(tp.slice(1, -1), ",").flatMap(p => {
    let rest = p.trim(); for (let m; (m = ["const ", "in ", "out "].find(x => rest.startsWith(x)));) rest = rest.slice(m.length).trimStart();
    let k = 0; while (k < rest.length && wordCh(rest[k])) k++;
    if (!k) return [];
    let def: string | undefined;
    for (let i = k, depth = 0; i < rest.length; i = tokenEnd(rest, i)) { if (depth === 0 && rest[i] === "=" && !rest.startsWith("=>", i)) { def = rest.slice(i + 1).trim(); break; } depth += nests(rest, i); }
    return [[rest.slice(0, k), def] as [string, string | undefined]];
  });
}
/** The aliases a declaration file declares, each checked whole. */
export function collectAliases(src: string): Aliases {
  src = lineEnds(src);
  const al: Aliases = new Map(); const order: [string, number][] = []; const c = new Cursor(src); c.rows = true;
  for (let i = 0, depth = 0; i < src.length;) {
    if (depth === 0 && src.startsWith("export", i) && (i === 0 || !wordCh(src[i - 1]))) {
      c.i = i;
      if (c.keyword("export")) { c.ws(); if (c.keyword("type")) { c.ws(); const name = c.ident(); if (name) { c.ws(); const tp = typeParams(c); c.ws(); if (c.eat("=")) { c.ws();
        const body = parseType(c, false, true); const end = c.i; c.i = i;
        if (ALIAS_WORD.test(maskedStrings(body))) c.fail(`type ${name}: a word (\`handler\`, \`draft\`, \`ref\`, \`io\`, \`pending\`, \`fails(…)\`, \`catches(…)\`) is a row's, not an alias's — it is written where a row names the alias, \`onChange?: handler ${name}\` (MO-8x)`);
        if (al.has(name)) c.fail(`type ${name} is declared twice (MO-8x)`);
        al.set(name, { params: tp ? aliasParams(tp) : [], body }); order.push([name, i]); i = end; continue; } } } }
      i += "export".length; continue;
    }
    depth += nests(src, i); i = tokenEnd(src, i);
  }
  for (const [name, at] of order) { try { expandIn(al.get(name)!.body, al, [name], new Set(al.get(name)!.params.map(p => p[0]))); } catch (e) { if (e instanceof ParseError) throw e; c.i = at; c.fail(`type ${name}: ${(e as Error).message}`); } }
  return al;
}

export function parseDeclarations(src: string): JsDecl[] {
  src = lineEnds(src);
  const c = new Cursor(src); c.rows = true; const out: JsDecl[] = [];
  const al = collectAliases(src);   // MO-8x
  const hosts: [string, string, number][] = [];   // MO-11u: each `renders(H)` — the fn, H, and where the word's `(` is
  const members: [string, number][] = [];   // MO-8t: each fn named as a method (`toaster.show`), and where its name ends
  for (;;) {
    c.ws();
    if (c.eof()) {   // MO-11u: H is a component this file declares — the place is said in the library's own rows, and named by no path
      for (const [fn, h, at] of hosts) if (!out.some(d => d.kind === "comp" && d.name === h)) { c.i = at; c.fail(`renders(${h}) on fn ${fn}: this file declares no component ${h} — the word names the component beneath which the library renders what the fn is given, declared here as \`export component ${h}(props: { … })\` (MO-11u)`); }
      // MO-8t: a method's row is written beside its object's — a `const`, or a fn that has methods of its own
      for (const [fn, at] of members) { const base = fn.slice(0, fn.indexOf(".")); if (!out.some(d => (d.kind === "value" || d.kind === "fn") && d.name === base)) { c.i = at; c.fail(`fn ${fn}: this file declares no const or fn ${base} — a method's row is written beside its object's, \`export const ${base}: …\` (MO-8t)`); } }
      // MO-14: an import is read in a host declaration (the view it states) and nowhere else — in a JS module's declaration
      // it was dropped without a word, and the types it named were not found (2026-11-29)
      const imp = out.some(d => d.kind === "host") ? undefined : out.find(d => d.kind === "import") as Extract<JsDecl, { kind: "import" }> | undefined;
      if (imp) { const n = imp.names[0]?.name ?? "T", f = JSON.stringify(imp.from); c.i = imp.span[0]; c.fail(`import … from ${f}: only a host declaration imports (its view's components, MO-14); here nothing reads the import and its names are no types — a type of another module is \`export type ${n} = import(${f}).${n}\`, or \`import(${f}).${n}\` where it is used (09 MO-8x)`); }
      return out;
    }
    const line = c.line;
    // MO-14: a host declaration (`host.d.rx`) — the `.rx` components a JS host renders, imported as an `.rx` module imports
    // them, and the view it makes of them (`export default component … = <tree>`)
    if (c.startsWith("import") && /^import[\s{]/.test(c.src.slice(c.i))) {
      const start = c.i; c.keyword("import"); c.ws(); const names: { name: string; alias: string }[] = [];
      if (!c.eat("{")) c.fail("a host declaration imports the components the host renders by their names, `import { Layout, Person } from \"./pages.rx\"` (MO-14a)");
      c.ws(); while (!c.startsWith("}")) { const name = c.ident() ?? c.fail("import name"); c.ws(); let alias = name; if (c.keyword("as")) { c.ws(); alias = c.ident() ?? c.fail("alias"); c.ws(); } names.push({ name, alias }); if (!c.eat(",")) break; c.ws(); } c.expect("}");
      c.ws(); if (!c.keyword("from")) c.fail("from"); c.ws();
      const from = parsePrimary(c); if (from.k !== "lit" || typeof from.v !== "string") c.fail("module path");
      // MO-14f: any other module is JavaScript — a component of the host's own, which an `.rx` component applies and the host renders through
      if (/\.rx$/.test((from as { v: string }).v) && !/^\.{1,2}\//.test((from as { v: string }).v)) c.fail(`import … from ${JSON.stringify((from as { v: string }).v)}: a host declaration imports the \`.rx\` modules whose components the host renders by a relative path (MO-14a)`);
      out.push({ kind: "import", names, from: (from as { v: string }).v, line, span: [start, c.i] }); continue;
    }
    const rowStart = c.i;
    if (!c.keyword("export")) c.fail("a declaration file declares exports: `export pure fn …`, `export fn …`, `export component …`, `export error …`, `export type …`");
    c.ws();
    if (c.keyword("default")) {   // MO-14b
      c.ws(); if (!c.keyword("component")) c.fail("export default component … = <tree>: the view a JS host makes of the `.rx` components it renders (MO-14b)");
      if (out.some(d => d.kind === "host")) c.fail("a host declaration states one view: `export default component … = …` is written once (MO-14b)");
      let provides: string[] | undefined; let nests: { kids: string; inside: string } | undefined;
      for (;;) {
        c.ws(false);
        if (c.keyword("provides")) { c.ws(false); provides = [...(provides ?? []), ...contextNames(c)]; continue; }
        if (c.keyword("nests")) { c.ws(false); c.expect("("); c.ws(); const kids = c.ident() ?? c.fail("nests(children in component): a field of the record (MO-11i)"); c.ws(); if (!c.keyword("in")) c.fail("nests(children in component) (MO-11i)"); c.ws(); const inside = c.ident() ?? c.fail("nests(children in component): the field that holds the component"); c.ws(); c.expect(")"); nests = { kids, inside }; continue; }
        break;
      }
      c.ws(false); if (!c.eat("=")) c.fail("export default component provides(…) nests(children in component) = <tree>: the words a factory's row has, then the records the host renders (MO-14b)");
      c.ws(); if (c.peek() !== "{" && c.peek() !== "[") c.fail("the host's tree is a record or a list of records, `{ component: Layout, children: [{ component: Person }] }` (MO-14b)");
      const treeStart = c.i; parsePrimary(c);
      out.push({ kind: "host", line, ...(provides ? { provides } : {}), ...(nests ? { nests } : {}), span: [rowStart, treeStart, c.i] }); continue;
    }
    if (c.startsWith("type") || c.startsWith("interface")) { const t0 = c.i; c.keyword("type") || c.keyword("interface"); c.ws(); const name = c.ident() ?? c.fail("type name"); c.ws(); typeParams(c); c.ws(); if (c.eat("=")) { c.ws(); parseType(c, false, true); } else if (c.startsWith("{")) { c.i = closes(c.src, c.i) ?? c.src.length; } out.push({ kind: "type", name, line, text: c.src.slice(t0, c.i) }); continue; }
    if (c.keyword("error")) {
      c.ws(); const name = c.ident() ?? c.fail("error class name"); c.ws(false);
      let fields: string[] | undefined;   // SV-5a: `(status, code: string)`, the fields of an instance sent to the client; none, name and message only
      if (c.eat("(")) { const t0 = c.i, shut = closes(c.src, t0 - 1); c.i = shut ?? c.src.length; fields = splitTop(c.src.slice(t0, shut === undefined ? c.i : shut - 1), ",").map(f => f.split(":")[0].replace(/\s+/g, "")).filter(f => f && f !== "?"); }   // an optional field keeps its `?` (`code?`): an instance may come without it
      out.push({ kind: "error", name, line, ...(fields?.length ? { fields } : {}) }); continue;
    }
    if (c.keyword("const")) { c.typeScope = new Set(); c.ws(); const name = c.ident() ?? c.fail("const name"); c.ws(false); const type = c.eat(":") ? (c.ws(), expanded(c, al, parseType(c, false, true))) : undefined; out.push({ kind: "value", name, line, ...(type ? { type } : {}) }); continue; }   // MO-8g
    if (c.keyword("context")) { c.ws(); const name = c.ident() ?? c.fail("context name");   // MO-12a
      const save = c.i; c.ws(false); let from: string | undefined;
      if (c.keyword("from")) { c.ws(false); const m = parsePrimary(c); if (m.k !== "lit" || typeof m.v !== "string") c.fail("export context c from \"<module>\": the module whose declaration declares the context (MO-12e)"); from = (m as { v: string }).v; } else c.i = save;   // MO-12e
      out.push({ kind: "context", name, line, ...(from !== undefined ? { from } : {}) }); continue; }
    if (c.keyword("component")) { out.push(parseJsComponent(c, line, al)); continue; }
    const side = c.keyword("server") ? "server" as const : c.keyword("client") ? "client" as const : undefined; c.ws();   // 12 SF-5: runs on one side only
    // 12 SF-5d (2026-12-02): \`export client const window: Window\` — a value only the browser has, whose every read is io
    if (side === "client" && c.keyword("const")) { c.typeScope = new Set(); c.ws(); const name = c.ident() ?? c.fail("const name"); c.ws(false); const type = c.eat(":") ? (c.ws(), expanded(c, al, parseType(c, false, true))) : undefined; out.push({ kind: "value", name, line, side, ...(type ? { type } : {}) }); continue; }
    if (side === "server" && c.startsWith("const")) c.fail("a value's row has one side, `client` (12 SF-5d): a value only the server has is read in a `server fn` through a `server fn` row");
    const pure = c.keyword("pure"); c.ws();
    // MO-15f (2026-12-01): \`export reads fn f(…)\` — a call that writes nothing and reads what may change (the clock, a
    // stored value, configuration): accepted where a call is made once, refused where an answer is kept (R-io-5). A word
    // only before \`fn\` or \`class\`, so \`reads\` stays a name
    const reads = !pure && /^reads[^\S\ufeff]+(?:fn|class)\b/.test(c.src.slice(c.i)) && c.keyword("reads"); if (reads) c.ws();
    // SV-7a (2026-12-03): \`export class C(…)\` — a class's constructor, with a fn's words: \`new C(…)\` reads it as a call reads a fn's
    const isFn = c.keyword("fn"), ctor = !isFn && c.keyword("class");
    if (!isFn && !ctor) c.fail("fn");
    if (ctor && side) c.fail("a class's row has no side: `server` and `client` are a fn's (12 SF-5) — `export class C(…)`");
    c.ws(); let name = c.ident() ?? c.fail(ctor ? "class name" : "fn name");
    // MO-8t (2026-11-25): a method of a value this file declares — `export fn toaster.show(…)`, `export fn toast.success(…)`
    { const at = c.i; while (c.peek() === ".") { c.i++; name += "." + (c.ident() ?? c.fail("a method's name: `fn toaster.show(…)` (MO-8t)")); } if (name.split(".").length > 2) c.fail("a method is named by one step from the value this file declares: `fn toaster.show(…)` (MO-8t)"); if (name.includes(".")) members.push([name, at]); }
    c.ws(); const tparams = typeParams(c); c.typeScope = new Set(tparams ? aliasParams(tparams).map(p => p[0]) : []); c.ws(); c.expect("("); c.ws();   // MO-8d: `fn f<const S extends string>(…)`, TypeScript's, for TY
    const params: string[] = []; const ptypes: (string | undefined)[] = []; const refs: boolean[] = [];
    const opts: boolean[] = [];
    const draftArgs: number[] = [];   // MO-10i (2026-11-22): `draft list: T[]` — a parameter the fn changes in place, now, and does not keep: a draft is given to it as it is
    while (!c.startsWith(")")) { const r = c.keyword("ref"); if (r) c.ws(); refs.push(r);
      { const sd = c.i; if (!r && c.keyword("draft")) { c.ws(); if (/^[A-Za-z_$]/.test(c.peek())) draftArgs.push(refs.length - 1); else c.i = sd; } }   /* a parameter named draft stays a name */ const rest = !r && c.eat("...");   /* MO-8h: a rest parameter, `...items: T[]` */ params.push((rest ? "..." : "") + (c.ident() ?? c.fail("param"))); c.ws(false); opts.push(c.eat("?")); c.ws(false); ptypes.push(c.peek() === ":" ? (c.i++, c.ws(), expanded(c, al, parseType(c, false, true))) : undefined); c.ws(); if (!c.eat(",")) break; c.ws(); }   // MO-10a: a ref parameter takes an accessor
    c.expect(")");
    if ((pure || reads) && draftArgs.length) c.fail(`${name}: a fn that changes what it is given (\`draft ${params[draftArgs[0]]}\`) is not \`${pure ? "pure" : "reads"}\` (MO-10i${reads ? ", MO-15f: a `reads` call writes nothing" : ""})`);
    const save = c.i; c.ws(false); let ret: string | undefined; let retIo: string | undefined; let shape: Shape | undefined; let held: [string, boolean, string[]][] | undefined; let waits: [boolean, string[]] | undefined;
    if (c.peek() === ":" ) { c.i++; c.ws(); const line0 = c.src.slice(c.i).split("\n")[0]; const t = codeOf(line0); const r = /\brejects\(|\binstantiates\b|\buses\(|\bcalls\(|\bprovides\(|\bnests\(|\bunder\(|\bjoins\(|\bmethods\(|(?<=[\w$)\]}>"'`]\s+)(renders|carries|trusted|forwards)\b/.exec(masked(t));   /* row words only at the row's top level: not in a string literal or inside brackets (`: "renders"`, `: { renders: boolean }`) */ if (/(^|[:,\[{]\s*)holds\s+[A-Za-z_$({\["']/.test(r ? t.slice(0, r.index) : t)) c.fail(gone("holds")); const fr = typeWords(al.size ? expanded(c, al, (r ? t.slice(0, r.index) : t).trim()) : r ? t.slice(0, r.index) : t, "result");   /* MO-8x */ if (!fr) c.fail(gone("pending"));   /* MO-10l: `pending` and `fails(…)` before a `ref` part; before a plain field (MO-10f, withdrawn, MO-8r 2026-11-23) they are refused by name, wherever in the result they are written */ held = fr.held; waits = fr.whole; shape = fr.parts ? shapeOf(fr.parts) : undefined; ret = fr.text || undefined; retIo = fr.marked; c.i += r ? r.index : line0.length; } else c.i = save;   // MO-10b: `ref T` is an accessor, read as T
    c.ws(false); let rejects: string[] | undefined;
    if (c.keyword("rejects")) { c.ws(); c.expect("("); rejects = parseClasses(c) ?? ["Error"]; c.ws(); c.expect(")"); }
    let written = false; let uses: string[] | undefined; let provides: string[] | undefined; let nests: { kids: string; inside: string } | undefined; let renders: string | undefined;
    for (;;) {                                                                             // MO-12b: `instantiates`, `uses(…)`, `provides(…)`, in any order
      c.ws(false);
      if (c.keyword("instantiates")) { written = true; continue; }
      for (const [w, why] of GONE_WORDS) if (c.keyword(w)) c.fail(why);
      // MO-11r: the placement vocabulary is `nests(children in component)` on a factory, and no word (MO-11s). The rest is
      // withdrawn (MO-8r), each refused by name with what is written instead
      if (c.keyword("carries")) c.fail(gone("renders(later)"));
      if (c.keyword("under")) c.fail(gone("nests(under)"));
      if (c.keyword("renders")) { c.ws(false);
        if (c.peek() !== "(") c.fail(gone("renders"));   // MO-11l, withdrawn (MO-8r, 2026-11-23): "here, where its result is bound"
        const at = c.i; c.i++; c.ws();
        if (c.keyword("root")) c.fail(gone("renders(root)"));
        if (c.keyword("later")) c.fail(gone("renders(later)"));   // MO-11o, withdrawn (MO-8r, 2026-11-23): "later, where a prop declared `renders` renders the result"
        // MO-11u (2026-11-24): `renders(H)` — the components the fn is given are rendered later, beneath an application of H, a component this file declares
        let h = c.ident(); if (!h || !/^[A-Z]/.test(h)) c.fail(RENDERS_HOST);
        while (c.peek() === ".") { c.i++; h += "." + (c.ident() ?? c.fail(RENDERS_HOST)); }
        c.ws(); if (!c.eat(")")) c.fail(RENDERS_HOST);
        if (renders !== undefined) c.fail(`fn ${name} says \`renders(…)\` twice: the components it is given are rendered beneath one component (MO-11u)`);
        renders = h!; hosts.push([name, h!, at]); continue; }
      if (c.keyword("calls")) c.fail(`\`calls(…)\` on fn ${name}: it is printed in an .rx module's signature, read off the fn's body (MO-9b), and is no word a JavaScript declaration says — a JS fn that runs a function it is given is declared without \`pure\` (MO-8j)`);   // W2 (2026-11-26)
      if (c.keyword("uses")) { c.ws(false); uses = [...(uses ?? []), ...contextNames(c)]; continue; }
      if (c.keyword("provides")) { c.ws(false); provides = [...(provides ?? []), ...contextNames(c)]; continue; }
      if (c.keyword("nests")) { c.ws(false); c.expect("("); c.ws(); const first = c.ident() ?? c.fail("nests(children in component): a field of the record (MO-11i)"); c.ws();
        if (c.keyword("in")) { c.ws(); const inside = c.ident() ?? c.fail("nests(children in component): the field that holds the component"); c.ws(); c.expect(")"); nests = { kids: first, inside }; continue; }   // MO-11i: a children field
        if (c.keyword("under")) c.fail(gone("nests(under)"));   // MO-11p, withdrawn (MO-8r, 2026-11-23): a parent link
        c.fail("nests(children in component) (MO-11i)"); }
      break;
    }
    const instantiates = written || refs.some(x => x) || shapeHasRef(shape) || shape === "comp" || !!uses || !!held || !!draftParts(ret) || (pure && renders !== undefined);   // MO-11u: a `pure` fn that keeps the components it is given, for H to render, made something to keep them in (a route) — one that makes nothing keeps nothing (MO-11g)   // MO-10i (2026-11-22): a result with a function part that hands out drafts is state the call made   // MO-10a: inferred from a ref on either side; MO-11f: a component handed back; MO-12b: a context read needs the caller's owner
    if (nests && shape !== "comp") c.fail(`nests(…) on fn ${name}: only a fn that hands back a Component renders what it is given (MO-11i)`);
    if (provides && shape !== "comp") c.fail(`provides(…) on fn ${name}: only a fn that hands back a Component provides a context, to what it renders (MO-12c)`);
    if (renders !== undefined && shape === "comp") c.fail(`renders(${renders}) on fn ${name}: a fn that hands back a Component renders what it is given inside the component it makes (MO-11f) — leave the word out`);
    // MO-10i: callbacks whose parameters are a library's drafts (`(update: (draft state: T) => void) => void`), by position;
    // the word is the .d.rx's, not TypeScript's
    const drafts = ptypes.flatMap((t, i) => { const ds = draftParams(t); return ds.length ? [[i, ds] as [number, number[]]] : []; });
    const partDrafts = draftParts(ret);
    // N7-3 (2026-12-02, the seventh review's b04): a field of an options record whose callback is given the library's draft
    // (`createWSStore(ws, { patch: handler (draft state: S, msg: T) => void })`), by parameter and field
    const fieldDrafts = ptypes.flatMap((t0, i): [number, string, number[]][] => { const t = (t0 ?? "").trim(); if (!(t.length >= 2 && t.startsWith("{") && t.endsWith("}"))) return []; return membersOf(t.slice(1, -1)).flatMap((f): [number, string, number[]][] => { const c = f.indexOf(":"); if (c < 0 || f.slice(0, c).includes("(")) return []; const ds = draftParams(f.slice(c + 1).trim()); return ds.length ? [[i, fieldName(f.slice(0, c)), ds]] : []; }); });
    for (const t of [...ptypes, ret]) if (t && TRACKED_WORD.test(maskedStrings(t))) c.fail(gone("tracked"));
    // C-3 (2026-12-01, the sixth review's N6-1): `listener(target)` / `listener(target, type)` before a callback parameter's
    // function type — `handler`, on the condition that what `target` is given is one of the platform's EventTargets
    // (rx-declare writes it where the only proof is the parameter's addEventListener)
    const listens: [number, string | null, number, number | undefined][] = [];
    for (let i = 0; i < ptypes.length; i++) {
      const t = ptypes[i]; if (!t) continue;
      const at = (n: string) => params.findIndex(p => p.replace(/^\.\.\./, "") === n);
      // the parameter's own function type, or a field's of a record it is
      const sites: [string | null, string][] = [[null, t]];
      if (t.startsWith("{") && t.endsWith("}")) for (const f of membersOf(t.slice(1, -1))) { const c = f.indexOf(":"); if (c >= 0) sites.push([fieldName(f.slice(0, c)), f.slice(c + 1).trim()]); }
      let text = t;
      for (const [field, ft] of sites) {
        const m = LISTENER_WORD.exec(ft); if (!m) continue;
        const rest = ft.slice(m[0].length), on = m[1], ty = m[2];
        const j = at(on); if (j < 0 || j === i) c.fail(`\`listener(${on})\` on fn ${name}: ${on} names no other parameter of the fn — it names the parameter whose argument the listener is added to (C-3)`);
        let k: number | undefined;
        if (ty !== undefined) { k = at(ty); if (k < 0 || k === i || k === j) c.fail(`\`listener(${on}, ${ty})\` on fn ${name}: ${ty} names no other parameter of the fn — it names the parameter that says the event's type (C-3)`); }
        if (!rest.startsWith("(")) c.fail(`\`listener(${on})\` on fn ${name}: it goes before a function type, the listener's (C-3)`);
        text = text.replace(m[0], "handler "); listens.push([i, field, j, k]);
      }
      ptypes[i] = text;
    }
    for (const t of [...ptypes, ret]) if (t && /\blistener\(/.test(maskedStrings(t))) c.fail(`\`listener(…)\` on fn ${name}: it goes before the function type of a fn's parameter or of a field of a record parameter, \`f: listener(target) (e: Event) => void\` — not in a result or a deeper type (C-3)`);
    for (const t of [...ptypes, ret]) if (t && HANDLER_MISPLACED.test(maskedStrings(t))) c.fail(`\`handler\` on fn ${name}: it goes before a function type, one the library calls later, outside any computation (MO-10g)`);
    for (const t of [...ptypes, ret]) if (t && PURE_MISPLACED.test(maskedStrings(t))) c.fail(`\`pure\` on fn ${name}: a fn's callback is a pure function already unless it says \`handler\` — \`pure\` before a function type is a JS component's prop's word (MO-10g)`);
    for (const t of ptypes) if (t && PENDING_MISPLACED.test(maskedStrings(t))) c.fail(`\`pending\` and \`fails(…)\` on fn ${name}: they go before a \`ref\` part of the result, and say how it is read (MO-10l)`);
    const cbs = callbacks(ptypes);   // MO-10g: before the word is taken out — only a function type marked `handler` is a callback
    for (let i = 0; i < ptypes.length; i++) ptypes[i] = stripHandler(stripDraft(ptypes[i])); ret = stripHandler(stripDraft(ret));
    // (MO-15f: why it is not \`pure\`, as rx-declare writes it on the line above, \`//@ reads: …\`)
    const readsWhy = reads ? /^\s*\/\/@ reads: (.+?)\s*$/.exec(c.src.split("\n")[line - 2] ?? "")?.[1] : undefined;
    const row: Extract<JsDecl, { kind: "fn" }> = { kind: "fn", name, pure, ...(reads ? { reads: true as const } : {}), ...(readsWhy !== undefined ? { readsWhy } : {}), params, rejects, line, ptypes, ret, ...(listens.length ? { listens } : {}), ...(retIo !== undefined ? { retIo } : {}), ...(draftArgs.length ? { draftArgs } : {}), ...(drafts.length ? { drafts } : {}), ...(fieldDrafts.length ? { fieldDrafts } : {}), ...(partDrafts ? { partDrafts } : {}), ...(side ? { side } : {}), ...(instantiates ? { refs, shape: shape ?? "value", instantiates } : {}), ...(written || uses ? { makes: true } : {}), ...(uses ? { uses } : {}), ...(provides ? { provides } : {}), ...(tparams ? { tparams } : {}), ...(nests ? { nests } : {}), ...(renders !== undefined ? { renders } : {}),  ...(held ? { held } : {}), ...(waits ? { waits } : {}), ...(cbs ? { cbs } : {}), ...(opts.some(Boolean) ? { opts } : {}), ...(ctor ? { ctor: true } : {}) };
    // one row an export: a fn with several signatures (TypeScript's overloads) is declared by one of them, and the library's own types say the rest (13 TY-4b)
    if (out.some(d => d.kind === "fn" && d.name === name)) c.fail(`fn ${name} is declared again: an export has one row. A fn with several signatures is declared by one of them (its words are the fn's), and TypeScript reads the others from the library's own types (MO-8b)`);
    out.push(row);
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
/** MO-10g: where a declared fn takes callbacks, by parameter: the whole parameter (`[true, []]`), or the fields of a record
 *  parameter (`[false, ["onSuccess"]]`); null where it takes none. A callback is a function type marked `handler` (revised
 *  2026-11-21): a function type alone says nothing of when the library calls it, so a closure passed there is pure. */
const isHandler = (t: string) => /^handler\s+\(/.test(t);
const LISTENER_WORD = /^listener\(\s*([A-Za-z_$][\w$]*)\s*(?:,\s*([A-Za-z_$][\w$]*)\s*)?\)\s*/;
function callbacks(ptypes: (string | undefined)[]): ([boolean, string[]] | null)[] | undefined {
  const out = ptypes.map((t): [boolean, string[]] | null => {
    if (!t) return null;
    if (isHandler(t)) return [true, []];
    // (N8-2, 2026-12-03: and the record after a named type, \`KeyBindingMap & { [key: string]: handler … }\`, which rx-declare
    // writes for the callbacks of a type the library names)
    const recs = splitTop(t, "&").map(x => x.trim()).filter(x => x.length >= 2 && x.startsWith("{") && x.endsWith("}"));
    if (recs.length) {
      const ms = recs.flatMap(r => members(r.slice(1, -1)));
      const fs = ms.flatMap(f => { const m = memberSplit(f); return m && isHandler(m[1].trim()) ? [memberKey(m[0].trim())] : []; });
      // N8-2: an index signature's \`handler\` is every field's the record does not name; a field it names without the word keeps its own
      if (fs.includes(EVERY_FIELD)) for (const f of ms) { const m = memberSplit(f); if (m && !m[0].trim().startsWith("[") && !isHandler(m[1].trim())) fs.push(`!${fieldName(m[0])}`); }
      return fs.length ? [false, fs] : null;
    }
    return null;
  });
  return out.some(Boolean) ? out : undefined;
}
/** A type text with its string literals and its comments blanked, so a word inside one is not read as a row. */
function maskedStrings(t: string): string {
  let out = "";
  for (let i = 0, e; i < t.length; i = e) { e = tokenEnd(t, i); out += "\"'`".includes(t[i]) ? "_".repeat(e - i) : t[i] === "/" && e > i + 1 ? " ".repeat(e - i) : t.slice(i, e); }
  return out;
}
type Held = [string, boolean, string[]][];
/** What `typeWords` read: `text`, the type as TypeScript reads it (the words taken out, the rest as written); `parts`, the
 *  same with each `ref` left where it stood (what MO-10b reads a result's shape off); `held`, the rows by tuple index or
 *  field path (`data`, `result.data`); `whole`, the rows of a result that is itself a `ref`. */
export type TypeWords = { text: string; parts: string; /** MO-10b: `text` with each `io` left where it stood, where one is written */ marked?: string; held?: Held; whole?: [boolean, string[]] };
/** The one reader of the words written before a type — `pending`, `fails(E)`, `ref` — by the type's structure: the whole
 *  type, the items of a tuple, the fields of a record. A word is one only at the head of such a part: inside a string
 *  literal (`"ref label"`), a type argument or a parameter list it is the type's own text.
 *  `result` (MO-10b, MO-10l): a declared result — `ref T` at the whole result, an item of its tuple or a field of its
 *  record, with `pending` and `fails(…)` before a `ref` and nowhere else (undefined otherwise).
 *  `props` (MO-10f): a native prop's type — `pending` and `fails(…)` before a field's type, in a record at any depth. */
export function typeWords(src: string, at: "result" | "props"): TypeWords | undefined {
  const t = src.trim(); const rows: [number, number][] = []; const refs: [number, number][] = []; const ios: [number, number][] = []; const held: Held = []; let whole: [boolean, string[]] | undefined; let bad = false;
  const fields = (a: number, b: number, prefix: string, depth: number) => {
    for (const [x0, y0] of memberRanges(t.slice(a + 1, b - 1))) {
      const x = x0 + a + 1, y = y0 + a + 1; const i = t.slice(x, y).indexOf(":"); if (i < 0) continue;
      const v = t.slice(x + i + 1, y);
      part(y - v.trimStart().length, y, prefix + fieldName(t.slice(x, x + i)), depth + 1);
    }
  };
  const part = (a: number, b: number, path: string | null, depth: number) => {
    let i = a; let holds = false; let fails: string[] = []; let any = false;
    if (at === "result" || depth > 0) for (let m; (m = /^(pending(?=\s+[A-Za-z_$({\["'])|fails\(([^)]*)\)(?=\s*[A-Za-z_$({\["']))\s*/.exec(t.slice(i, b))); i += m[0].length) { any = true; if (m[1] === "pending") holds = true; else fails = m[2].split("|").map(y => y.trim()).filter(Boolean); }
    if (any) rows.push([a, i]);
    const rest = t.slice(i, b); const record = rest.length >= 2 && rest.startsWith("{") && rest.endsWith("}");
    if (at === "props") { if (any) held.push([path ?? "", holds, fails]); if (record) fields(i, b, path === null ? "" : path + ".", depth); return; }
    // MO-10b (2026-11-26): `io` before a function type — a function of the result that does something, whatever it answers
    const io = at === "result" ? /^io\s+(?=\()/.exec(rest) : null;
    if (io) { if (any) bad = true; ios.push([i, i + io[0].length]); return; }
    const r = /^ref\s+/.exec(rest);
    if (r) { refs.push([i, i + r[0].length]); if (any) { if (path === null) whole = [holds, fails]; else held.push([path, holds, fails]); } }
    // MO-10m (2026-11-29, restoring what MO-8r withdrew on 2026-11-23): a field of the result's record that waits or fails
    // where it is read — Solid 2's store and projection fields over an async computation (a getter that reads one)
    else if (any && depth === 1 && path !== null && path !== "" && !/^\d+$/.test(path)) held.push([path, holds, fails]);
    else if (any) bad = true;
    else if (depth === 0) {
      const ro = /^readonly\s+(?=\[)/.exec(rest)?.[0].length ?? 0; const body = rest.slice(ro);
      if (body.length >= 2 && body.startsWith("[") && body.endsWith("]")) topRanges(body.slice(1, -1), ",").forEach(([x, y], k) => part(i + ro + 1 + x, i + ro + 1 + y, String(k), 1));
      else if (!ro && record) fields(i, b, "", 0);
    }
  };
  part(0, t.length, null, 0);
  const without = (cuts: [number, number][]) => { let out = ""; let from = 0; for (const [a, b] of [...cuts].sort((p, q) => p[0] - q[0])) { out += t.slice(from, a); from = b; } return out + t.slice(from); };
  const parts = without(rows);
  if (at === "result" && (bad || /\bpending\s+[A-Za-z_$({\["']|\bfails\([^)]*\)\s*[A-Za-z_$({\["']/.test(maskedStrings(parts)))) return undefined;
  return { text: without([...rows, ...refs, ...ios]), parts, ...(ios.length ? { marked: without([...rows, ...refs]) } : {}), ...(held.length ? { held } : {}), ...(whole ? { whole } : {}) };
}
/** MO-10f: a native prop's field rows, `{ data: pending fails(Error) T }` — the type as TypeScript reads it, and the rows
 *  by field path; the row words are `.rx`'s own (CN-4a), so a field reads as an `.rx` value with those rows would (MO-8i). */
export function fieldRows(t: string): { text: string; held?: Held } { const w = typeWords(t, "props")!; return { text: w.text, ...(w.held ? { held: w.held } : {}) }; }
/** MO-8d: a declaration's type parameters, `<const S extends string>`, as text (TypeScript's: the checker reads none of it). */
function typeParams(c: Cursor): string | undefined {
  if (c.peek() !== "<") return undefined;
  const t0 = c.i; c.i = closes(c.src, t0) ?? c.src.length;
  return c.src.slice(t0, c.i);
}

/** MO-11: `Component` or `Component<P>`, and nothing that only contains one (`Component[]`). */
/** MO-11t: `View`, `View | undefined`, `string | View` — a prop that takes a view where the library reads it. A function
 *  giving one is a render prop (MO-11k), and a union with a function in it is not read as either. */
export function isViewType(t: string): boolean {
  const alts = splitTop(t, "|"); return alts.some(a => a.trim() === "View") && !alts.some(a => a.includes("=>") || isComponentType(a));
}
/** MO-11c (2026-11-24): a type that holds a `Component` inside a record or an array, read from its text — a record's
 *  field, an array's element, the last argument of `Array<…>`, `Record<K, …>`, `Partial<…>`, `Readonly<…>`, `Required<…>`:
 *  `{ Heading?: Component<{ depth: number }> }`, `Record<string, Component>`, `Component[]`. A function type holds none
 *  (what it is given is the library's to say), and a `Component` itself is MO-11c's own case. */
export function holdsComponent(t: string, inside = false, depth = 0): boolean {
  t = t.trim().replace(/^readonly\s+/, ""); if (!t || depth > 8) return false;
  const alts = splitTop(t, "|"); if (alts.length > 1) return alts.some(a => holdsComponent(a, inside, depth + 1));
  const parts = splitTop(t, "&"); if (parts.length > 1) return parts.some(a => holdsComponent(a, inside, depth + 1));
  if (fnType(t)) return false;
  if (isComponentType(t)) return inside;
  if (t.endsWith("[]")) return holdsComponent(t.slice(0, -2), true, depth + 1);
  if (t.startsWith("[") && t.endsWith("]")) return splitTop(t.slice(1, -1), ",").some(x => holdsComponent(x, true, depth + 1));
  if (t.startsWith("{") && t.endsWith("}")) return splitTop(t.slice(1, -1), ",;\n").some(f => { const i = f.indexOf(":"); return i >= 0 && holdsComponent(f.slice(i + 1), true, depth + 1); });
  const g = /^(?:Array|ReadonlyArray|Record|Partial|Readonly|Required)\s*</.exec(t);
  if (g && t.endsWith(">")) { const args = splitTop(t.slice(g[0].length, -1), ","); return args.length > 0 && holdsComponent(args[args.length - 1], true, depth + 1); }
  return false;
}
function isComponentType(t: string): boolean {
  const alts = splitTop(t, "|"); if (alts.length > 1) return alts.some(a => isComponentType(a));   // MO-11c: `string | Component` (a polymorphic `as`), `Component | undefined`
  const parts = splitTop(t, "&"); if (parts.length > 1) return isComponentType(parts[0]);   // MO-11m: `Component & { paths: … }`, a component with properties
  const m = /^Component\s*/.exec(t); if (!m) return false; const r = t.slice(m[0].length); if (!r) return true; if (r[0] !== "<") return false;
  let depth = 0; for (let i = 0; i < r.length; i++) { if (r[i] === "<") depth++; else if (r[i] === ">" && r[i - 1] !== "=" && --depth === 0) return i === r.length - 1; }
  return false;
}
/** MO-10i: a function type's parameter list (`(a: A, b: B) => R` → `a: A, b: B`), or null. */
export function fnParamsText(t: string): string | null {
  t = t.trim().replace(/^handler\s+(?=\()/, ""); const e = t.startsWith("(") ? closes(t, 0) : undefined;
  return e !== undefined && /^\s*=>/.test(t.slice(e)) ? t.slice(1, e - 1) : null;
}
/** MO-10i: the positions of a function type's parameters written `draft` (`(draft state: T) => void` → [0]). */
function draftParams(t: string | undefined): number[] {
  const ps = t === undefined ? null : fnParamsText(t); if (ps === null) return [];
  return splitTop(ps, ",").flatMap((p, i) => /^draft\s+[A-Za-z_$]/.test(p) ? [i] : []);
}
/** MO-10i: for a function type, its callback parameters' draft positions. */
function draftsOfFn(t: string): [number, number[]][] {
  const ps = fnParamsText(t); if (ps === null) return [];
  return splitTop(ps, ",").flatMap((p, i) => { const c = p.indexOf(":"); const ds = c < 0 ? [] : draftParams(p.slice(c + 1).trim()); return ds.length ? [[i, ds] as [number, number[]]] : []; });
}
/** MO-10i: a result's function parts that take draft callbacks (`[ref T, (update: (draft s: T) => void) => void]`), by tuple index or field name. */
function draftParts(ret: string | undefined): Record<string, [number, number[]][]> | undefined {
  if (!ret) return undefined; const t = ret.trim(); const out: Record<string, [number, number[]][]> = {};
  if (t.startsWith("[") && t.endsWith("]")) splitTop(t.slice(1, -1), ",").forEach((x, i) => { const d = draftsOfFn(x); if (d.length) out[String(i)] = d; });
  else if (t.startsWith("{") && t.endsWith("}")) for (const f of members(t.slice(1, -1))) { const c = f.indexOf(":"); if (c < 0) continue; const d = draftsOfFn(f.slice(c + 1).trim()); if (d.length) out[fieldName(f.slice(0, c))] = d; }
  return Object.keys(out).length ? out : undefined;
}
/** The words and forms a declaration had and has no more, each with what says it now: a row written with one is refused
 *  by that message, not read as a type that ends in a name (09 MO-8i, the pruning of 2026-11-22; MO-8r, the withdrawals
 *  of 2026-11-23). One table: a migration message is found here and nowhere else. The first four are plain words,
 *  refused wherever a row's words are read (`GONE_WORDS`); the rest are refused where their form is recognised. */
const GONE: [string, string][] = [
  ["forwards", "`forwards` is not a word of a declaration: a `pure` fn that makes nothing hands what it is given back only as its result, so its call among a factory's arguments already hands its components on (MO-11g) — leave the word out"],
  ["joins", "`joins(…)` is not a word of a declaration: how a router joins a nested path with its parents' is that router's rule (08 CN-8c), and its own types say it — leave the word out"],
  ["methods", "`methods(…)` is not a word of a declaration: a method of an instance is a call whose answer may change (02 E-10); where it is made once, the argument says so with `peek` — leave the word out"],
  ["trusted", "`trusted` is not a word of a declaration (MO-8j): a row is taken on the declaration's word unless the project asks for strict declarations, and then it is shown by `rx-verify --record` — leave the word out"],
  ["renders", "`renders` alone is not a word of a declaration (MO-8r, withdrawn 2026-11-23: one library wrote it): a component given to a fn that says nothing of where it renders it is checked under a root of its own (MO-11s) — leave the word out, and give the component what it needs as its props; where the library renders what the fn is given beneath a component of its own, the row names that component, `renders(Toaster)` (MO-11u)"],
  ["pending", "`pending` there is not a word of a declaration, nor is `fails(…)`: they stand only before a part of a result read where it waits or fails — a `ref` part — the whole result, an item of its tuple or a field of its record, `pending fails(Error) ref T` (MO-10l) — or a field of the result's record, `{ data: pending fails(Error) T }` (MO-10m); not deeper, before a tuple's plain item, or before the whole result when it is no `ref`"],
  ["renders(later)", "`renders(later)` is not a word of a declaration, nor is `renders` before a prop's type (MO-8r, withdrawn 2026-11-23: one library wrote them): a tree of components a library renders later is given to a factory — a fn of the app's own JavaScript that takes the tree as records and hands back the component that renders it, declared `Component provides(…) nests(children in component)` (MO-11f, MO-11i) — or is built in JavaScript, in a module that imports the `.rx` pages (11 CP-4d). With no word, a component given to a fn is checked under a root of its own (MO-11s); where the library renders what the fn is given beneath a component of its own, the row names that component, `renders(RouterProvider)` (MO-11u)"],
  ["nests(under)", "`nests(component under parent)` is not a word of a declaration (MO-8r, withdrawn 2026-11-23: one library wrote it): a tree is written as records, each one's children in a field — `nests(children in component)` on the factory that is given them (MO-11i), which a few lines of the app's own JavaScript make of a library that links a child to its parent"],
  ["outlet", "`outlet` is not a word of a declaration (MO-8r, withdrawn 2026-11-23: one library wrote it): a layout renders its pages as `props.children`, which a factory declared `nests(children in component)` gives it (MO-11i) — the app's own module passes the library's outlet as the layout's children. Leave the word out: the component is then one that renders nothing of the app's"],
  ["tracked", "`tracked` is not a word of a declaration: a fn's parameter typed as a function without `handler` is a pure function already, however the library calls it, and a component's prop the library calls while it computes says `pure` (MO-10g)"],
  ["renders(root)", "`renders(root, …)` is not a word of a declaration: a component given to a fn that says nothing of where it renders it is already checked under a root of its own (MO-11s) — leave the word out"],
  ["holds", "`holds` on a field is now `pending`, the row `.rx` reads it with (MO-8i)"],
];
const GONE_WORDS = GONE.slice(0, 4);
const gone = (word: string): string => GONE.find(g => g[0] === word)![1];
/** `tracked` was a word before a function type (a callback the library calls inside a computation of its own). A function
 *  type without `handler` is a pure function already (MO-10g), which is all the checker read of it: the word is refused, so
 *  that a row written with it is not read by the prop's name instead. */
const TYPE_AT = "(?<=^\\s*|[:|&?(<\\[]\\s*|=>\\s*)";   // where a type begins: a word there is the .d.rx's, and a field or a method of that name is not
const TRACKED_WORD = new RegExp(`${TYPE_AT}tracked\\s+(?=\\()`);
const PENDING_MISPLACED = new RegExp(`${TYPE_AT}(pending\\s+[A-Za-z_$({\\["']|fails\\([^)]*\\)\\s*[A-Za-z_$({\\["'])`);
const RENDERS_HOST = "renders(H): H is a component this file declares, named as its tag is (`renders(Toaster)`, `renders(Toast.List)`) — the components the fn is given are rendered later, beneath an application of it (MO-11u). `renders(later)` and `renders(root, …)` are not words of a declaration";
/** MO-10g: `handler` before a function type — the library calls it later, outside any computation (an event, a mutation's
 *  `onSuccess`), so a closure passed there is a handler's: imperative scope. The word is the .d.rx's, not TypeScript's. */
const HANDLER_MISPLACED = new RegExp(`${TYPE_AT}handler\\s+[A-Za-z_$0-9{\\["'\`]`);
/** MO-10g (2026-11-29): `pure` before a function type is a JS component's prop's word — the library calls it while it
 *  computes. Anywhere else in a type (a fn's parameter, deeper in a prop's type) it is refused: a fn's callback is pure
 *  unless it says `handler` already. */
const PURE_MISPLACED = new RegExp(`${TYPE_AT}pure\\s+(?=\\()`);
/** `t` without what `re` finds outside its string literals: a word of the type's own text (`"handler (x)"`) is not the `.d.rx`'s. */
const cutWords = (t: string | undefined, re: RegExp) => { if (t === undefined) return t; let out = ""; let at = 0; for (const m of maskedStrings(t).matchAll(re)) { out += t.slice(at, m.index); at = m.index + m[0].length; } return out + t.slice(at); };
const stripHandler = (t: string | undefined) => cutWords(t, new RegExp(`${TYPE_AT}handler\\s+(?=\\()`, "g"));
const stripDraft = (t: string | undefined) => cutWords(t, /\bdraft\s+(?=[A-Za-z_$][\w$]*\s*[?:,)])/g);

/** MO-8o: a component's props — a type the library declares, then the record of the fields that carry words, or the record
 *  alone. MO-8x: props that are an alias of the file are read as its text is written in their place. */
function propsOf(c: Cursor, al: Aliases, props: JsProp[]): string | undefined {
  let pt: string | undefined;
  if (!c.startsWith("{") || !closesProps(c.src, c.i)) {
    const t = propsTypeOf(c), x = expanded(c, al, t);
    if (x !== t && c.peek() === ")") { const s = new Cursor(`${x})`); s.rows = true; try { return propsOf(s, al, props); } catch (e) { return c.fail(`the props, as the file's types write them out: ${(e as Error).message}`); } }
    pt = x;
  }
  if (c.eat("{")) propFields(c, al, props);
  return pt;
}
/** MO-11a: the fields of a component's props record, after its `{`. */
function propFields(c: Cursor, al: Aliases, props: JsProp[]): void {
  for (;;) {
    c.ws(); if (c.eat("}")) break;
    { const at = c.i; if (c.keyword("readonly")) { c.ws(false); if (c.startsWith("?") || c.startsWith(":")) c.i = at; } }   // MO-10b: `readonly` is a modifier of the field, not its name (a prop may be named `readonly`)
    const fname = c.ident() ?? c.fail("a prop name"); c.ws(false); const optional = c.eat("?"); c.ws(false);
    let type: string | undefined; let catches: string[] | "*" | undefined;
    if (c.eat(":")) {
      c.ws(false);
      if (c.keyword("catches")) { c.ws(false); c.expect("("); c.ws(); if (c.eat("*")) catches = "*"; else catches = parseClasses(c) ?? "*"; c.ws(); c.expect(")"); c.ws(false); }
      const t0 = c.i; let depth = 0;
      while (!c.eof()) {
        const ch = c.peek(); if (depth === 0 && (ch === ";" || ch === "," || ch === "}" || ch === "\n" || c.startsWith("//"))) break;
        depth += nests(c.src, c.i); c.i = tokenEnd(c.src, c.i);
      }
      const t = c.src.slice(t0, c.i).trim(); type = t ? expanded(c, al, t) : undefined;
    }
    if (type && /^renders\s+/.test(type)) c.fail(gone("renders(later)"));   // MO-11o, withdrawn (MO-8r, 2026-11-23): `router: renders any`
    if (type && TRACKED_WORD.test(maskedStrings(type))) c.fail(gone("tracked"));
    let handler = false; if (type && /^handler\s+/.test(type)) { handler = true; type = type.replace(/^handler\s+/, "") || undefined; if (!type || !fnType(type)) c.fail(`\`handler\` on prop ${fname}: it goes before a function type, one the library calls later, outside any computation (MO-10g)`); }
    let pureWord = false; if (!handler && type && /^pure\s+/.test(type)) { pureWord = true; type = type.replace(/^pure\s+/, "") || undefined; if (!type || !fnType(type)) c.fail(`\`pure\` on prop ${fname}: it goes before a function type, one the library calls while it computes — a render, a memo — so a closure given there only computes (MO-10g)`); }
    if (type && PURE_MISPLACED.test(maskedStrings(type))) c.fail(`\`pure\` on prop ${fname}: it goes first, before the prop's function type (MO-10g)`);
    props.push({ name: fname, optional, ...(type ? { type } : {}), ...(catches ? { catches } : {}),  component: !!type && isComponentType(type), ...(type && holdsComponent(type) ? { components: true } : {}), ...(fname !== "children" && type && isViewType(type) ? { view: true } : {}), ...(type && /=>\s*View\s*$/.test(type) ? { render: true } : type && handler && !isComponentType(type) && fnType(type) ? { callback: true } : type && !isComponentType(type) && fnType(type) ? { pure: true, ...(pureWord ? { pureWord: true } : {}) } : {}) });   // pure: MO-10g, a function type without `handler` (pureWord: marked `pure`) — the checker reads it (`jsPropHandles`), whatever the prop's name
    c.ws(false); if (!c.eat(";") && !c.eat(",") && c.peek() !== "\n") { c.ws(); c.expect("}"); break; }   // a newline separates fields too, as in TypeScript
  }
}
/** MO-11a: `component A(props: { href: string; children?: View }) fails(…) shape(…)`. */
function parseJsComponent(c: Cursor, line: number, al: Aliases): JsDecl {
  c.ws(); let name = c.ident() ?? c.fail("component name");
  while (c.peek() === ".") { c.i++; name += "." + (c.ident() ?? c.fail("a member component's name: `component Dialog.Root(…)`")); }   // MO-11q
  c.ws(); const tparams = typeParams(c); c.typeScope = new Set(tparams ? aliasParams(tparams).map(p => p[0]) : []);   // MO-8d: `component Select<Option, G = never>(…)`, TypeScript's, for TY
  c.ws(); c.expect("("); c.ws();
  const props: JsProp[] = []; let propsType: string | undefined;
  if (!c.startsWith(")")) {
    if (c.ident() !== "props") c.fail("a component's props: `(props: { … })`"); c.ws(); c.expect(":"); c.ws();
    propsType = propsOf(c, al, props);
    c.ws();
  }
  c.expect(")");
  let fails: string[] = []; let content: ContentShape | undefined; let uses: string[] | undefined; let provides: string[] | undefined;
  for (;;) {
    c.ws(false);
    for (const [w, why] of GONE_WORDS) if (c.keyword(w)) c.fail(why);
    if (c.keyword("outlet")) c.fail(gone("outlet"));   // MO-11p, withdrawn (MO-8r, 2026-11-23)
    if (c.keyword("fails")) { c.ws(false); c.expect("("); fails = parseClasses(c) ?? ["Error"]; c.ws(); c.expect(")"); continue; }
    if (c.keyword("uses")) { c.ws(false); uses = [...(uses ?? []), ...contextNames(c)]; continue; }          // MO-12b
    if (c.keyword("provides")) { c.ws(false); provides = [...(provides ?? []), ...contextNames(c)]; continue; }   // MO-12c
    if (c.keyword("shape")) { c.ws(false); c.expect("("); const t0 = c.i; while (!c.eof() && c.peek() !== ")") c.i++; const t = c.src.slice(t0, c.i); c.expect(")"); try { content = contentShapeOf(t); } catch (e) { c.fail((e as Error).message); } continue; }
    break;
  }
  return { kind: "comp", name, line, props, fails, ...(content ? { content } : {}), ...(uses ? { uses } : {}), ...(provides ? { provides } : {}), ...(tparams ? { tparams } : {}), ...(propsType ? { propsType } : {}) };
}
/** Whether the record that opens at `j` closes a component's props: its `}` is followed by the `)` of the parameter. */
function closesProps(src: string, j: number): boolean { const e = closes(src, j); return e !== undefined && /^\s*\)/.test(src.slice(e)); }
/** MO-8o: a component's props as a type the library declares, `props: Kit.SelectProps<Option>`, with the fields that carry
 *  words in a record after it, `… & { onChange?: handler (v: Option) => void }`: the type's text, TypeScript's (the checker
 *  reads none of it), up to the `&` before a record that closes the props, or to the `)` that does. The cursor is left on
 *  that record's `{`, or on the `)`. */
function propsTypeOf(c: Cursor): string {
  const t0 = c.i; let depth = 0;
  const done = (end: number) => { const t = c.src.slice(t0, end).trim(); if (!t) c.fail("a component's props: `(props: { … })`, or a type and the fields that carry words, `(props: Kit.Props & { … })`"); return t; };
  while (!c.eof()) {
    const ch = c.peek();
    if (depth === 0 && ch === ")") return done(c.i);
    if (depth === 0 && ch === "&") {
      let j = c.i + 1; while (/\s/.test(c.src[j] ?? "")) j++;
      if (c.src[j] === "{" && closesProps(c.src, j)) { const t = done(c.i); c.i = j; return t; }
    }
    depth += nests(c.src, c.i); c.i = tokenEnd(c.src, c.i);
  }
  return c.fail("a component's props: the `)` that closes them");
}
/** MO-12: `(router, theme)` — contexts the same declaration file declares. */
export function contextNames(c: Cursor): string[] {
  c.expect("("); const out: string[] = [];
  for (;;) { c.ws(); if (c.eat(")")) return out; out.push(c.ident() ?? c.fail("a context name")); c.ws(); if (!c.eat(",")) { c.ws(); c.expect(")"); return out; } }
}

/** MO-10b: what a primitive's result is — a reader (`ref T`, an accessor), an io function, a value; or a tuple or record of
 *  those (only the result and its parts are declared). */
export type Part = "ref" | "fn" | "value";
export type Shape = Part | "comp" | { items: Part[] } | { fields: [string, Part][] };   // "comp": the whole result is a component (MO-11f)
/** The pieces of a type's text between separators written at its top level: not inside brackets, and not inside a string
 *  literal (`"a, b"` is one piece). Each as the range of the piece, trimmed; empty pieces are left out. */
export function topRanges(s: string, seps: string): [number, number][] {
  const out: [number, number][] = []; let depth = 0, from = 0;
  const push = (a: number, b: number) => { const piece = s.slice(a, b); const t = piece.trim(); if (t) { const at = a + piece.length - piece.trimStart().length; out.push([at, at + t.length]); } };
  for (let i = 0; i < s.length; i = tokenEnd(s, i)) {
    if (depth === 0 && seps.includes(s[i])) { push(from, i); from = i + 1; }
    depth += nests(s, i);
  }
  push(from, s.length); return out;
}
export function splitTop(s: string, seps: string): string[] { return topRanges(s, seps).map(([a, b]) => s.slice(a, b)); }
// ---- a record's members, as TypeScript separates them (2026-11-28) ---------------------------------------------------------
// `,` and `;` end a member, and so does a line break, unless the line ends, or the next begins, with a token that goes on
// with the type (`string |` / `| number`, `=>`, a conditional's `?` and `:`, `extends`, an opening bracket). A comment is
// no part of a member. compiler/src/parse.rs `member_ranges`.
const GOES_ON_AFTER = new Set(["|", "&", "=>", ":", ",", "?", "(", "<", "=", "[", "{", "extends", "keyof", "typeof", "infer", "readonly", "unique", "new", "asserts", "is"]);
const GOES_ON_BEFORE = new Set(["|", "&", "=>", "?", ":", "extends", ".", ")", "]", ">", "}"]);
function sigToken(s: string, i: number, end: number): [number, number] | null {
  while (i < end) {
    if (/\s/.test(s[i])) { i++; continue; }
    if (s.startsWith("//", i) || s.startsWith("/*", i)) { i = tokenEnd(s, i); continue; }
    if (wordCh(s[i])) { let j = i; while (j < end && wordCh(s[j])) j++; return [i, j]; }
    return [i, Math.min(tokenEnd(s, i), end)];
  }
  return null;
}
export function memberRanges(s: string): [number, number][] {
  const out: [number, number][] = []; let depth = 0, first = -1, last: [number, number] | null = null;   // one pass: the member's first and last token as it goes
  const push = () => { if (first >= 0 && last) out.push([first, last[1]]); first = -1; last = null; };
  for (let i = 0; i < s.length;) {
    const ch = s[i];
    if (depth === 0 && (ch === "," || ch === ";")) { push(); i++; continue; }
    if (depth === 0 && ch === "\n") { const n = sigToken(s, i + 1, s.length); if (last && n && !GOES_ON_AFTER.has(s.slice(last[0], last[1])) && !GOES_ON_BEFORE.has(s.slice(n[0], n[1]))) push(); i++; continue; }
    if (/\s/.test(ch)) { i++; continue; }
    if (s.startsWith("//", i) || s.startsWith("/*", i)) { i = tokenEnd(s, i); continue; }
    let e = i; if (wordCh(ch)) { while (e < s.length && wordCh(s[e])) e++; } else e = tokenEnd(s, i);
    if (first < 0) first = i; last = [i, e]; depth += nests(s, i); i = e;
  }
  push(); return out;
}
export function members(s: string): string[] { return memberRanges(s).map(([a, b]) => s.slice(a, b)); }
/** `members`, where a local of that name hides it. */
const membersOf = (s: string): string[] => members(s);
/** MO-10b: a part of a declared result. `fn`: a function called for what it does — one the row marks `io`, or one whose
 *  type answers nothing or a promise; it is io, called from imperative scope. A function that answers a value and is
 *  not marked is a value like any other: the row's promise is that it only computes (2026-11-26: it was `fn`, io by a
 *  name it was bound to and not as a field — `{ read } = make(); read()` refused where `c.read()` was not). */
/** A function type, as written (a prop's, a parameter's): what a part of a result is called for is `partOf`'s. */
export const fnType = (t: string) => t.startsWith("(") && /\)\s*=>/.test(t);
function partOf(t: string): Part {
  if (/^ref\s/.test(t)) return "ref";
  if (/^io\s+\(/.test(t)) return "fn";
  if (t.startsWith("(") && /\)\s*=>/.test(t)) { const end = closes(t, 0); const r = end === undefined ? "" : t.slice(end).trim().replace(/^=>\s*/, ""); return /^(void|Promise<[\s\S]*>)$/.test(r) || end === undefined || !t.slice(end).trim().startsWith("=>") ? "fn" : "value"; }
  return "value";
}
/** A declared field's name: `readonly width?` is `width` (the modifier and the `?` are TypeScript's, not the name's). */
export function fieldName(k: string): string { return k.trim().replace(/^readonly\s+/, "").replace(/\?$/, ""); }
/** N8-2 (2026-12-03, re-check 8's R8-2): the name a record type's index signature (\`[key: string]: T\`) is kept under among
 *  its fields — a word written on it is a word of every field the record does not name. The crate's \`EVERY_FIELD\`. */
export const EVERY_FIELD = "[…]";
/** A member of a record type split at the colon that ends its key (the colon inside an index signature's brackets is the
 *  key's own). The crate's \`member_split\`. */
export function memberSplit(f: string): [string, string] | undefined {
  const t = f.trim();
  if (t.startsWith("[")) { const end = closes(t, 0); if (end === undefined) return undefined; const rest = t.slice(end), at = rest.indexOf(":"); return at >= 0 && !rest.slice(0, at).trim() ? [t.slice(0, end), rest.slice(at + 1)] : undefined; }
  const at = f.indexOf(":"); return at < 0 ? undefined : [f.slice(0, at), f.slice(at + 1)];
}
/** A record member's key as the words are kept by it: a field's name, or \`EVERY_FIELD\` for an index signature. */
export const memberKey = (k: string): string => k.trim().startsWith("[") ? EVERY_FIELD : fieldName(k);
/** N8-2: whether a record's words mark \`field\` — named, or not named and covered by the index signature's word (\`!f\`: a
 *  field the record names without it). The crate's \`field_marked\`. */
export const fieldMarked = (fields: readonly string[], field: string): boolean => fields.includes(field) || (fields.includes(EVERY_FIELD) && !fields.includes(`!${field}`));
function shapeOf(t: string): Shape {
  if (/^readonly\s+\[/.test(t)) return shapeOf(t.replace(/^readonly\s+/, ""));   // MO-10b: a read-only tuple is a tuple (`as const` results)
  if (t.startsWith("[") && t.endsWith("]")) return { items: splitTop(t.slice(1, -1), ",").map(partOf) };
  if (t.startsWith("{") && t.endsWith("}")) return { fields: members(t.slice(1, -1)).map(f => { const i = f.indexOf(":"); return [fieldName(f.slice(0, i)), partOf(f.slice(i + 1).trim())] as [string, Part]; }) };
  if (isComponentType(t)) return "comp";
  return partOf(t);
}
export function shapeHasRef(s?: Shape): boolean { return !!s && (s === "ref" || (typeof s === "object" && ("items" in s ? s.items : s.fields.map(f => f[1])).includes("ref"))); }

/** RG-4b, 07 §5: a destructuring pattern, `{ a, b: c, d = 1, e: { f }, ...rest }` or `[a, , b, ...rest]`. */
type Pat = { k: "name"; name: string; line: number; span: [number, number] } | { k: "obj"; props: { key: string; pat: Pat; dflt?: Expr }[]; rest?: Pat } | { k: "arr"; items: ({ pat: Pat; dflt?: Expr } | null)[]; rest?: Pat };
function parseRest(c: Cursor, close: string): Pat {
  c.i += 3; c.ws(); const line = c.line, start = c.i; const name = c.ident(); if (!name || KEYWORDS.has(name)) c.fail("a name for the rest"); c.binds(name!); const span: [number, number] = [start, c.i]; c.ws();
  if (!c.startsWith(close)) c.fail(`a rest element is last, with no default: \`...${name}${close}\``);
  return { k: "name", name: name!, line, span };
}
function parsePattern(c: Cursor): Pat {
  c.ws();
  if (c.eat("{")) {
    const props: { key: string; pat: Pat; dflt?: Expr }[] = [];
    for (;;) {
      c.ws(); if (c.startsWith("}")) break;
      if (c.startsWith("...")) { const rest = parseRest(c, "}"); c.expect("}"); return { k: "obj", props, rest }; }
      // RG-4b (2026-11-26): a key that is no name is written as a string, and bound to a name: `{ "aria-label": label }`
      const kline = c.line, kstart = c.i; const quoted = c.peek() === "\"" || c.peek() === "'" ? parsePrimary(c) : undefined;
      if (quoted && (quoted.k !== "lit" || typeof quoted.v !== "string")) c.fail("a field name");
      const key = quoted ? (quoted as { v: string }).v : c.ident() ?? c.fail("a field name"); const kspan: [number, number] = [kstart, c.i]; c.ws();
      if (quoted && !c.startsWith(":")) c.fail(`a name for the field: \`{ ${JSON.stringify(key)}: name }\``);
      const pat: Pat = c.eat(":") ? parsePattern(c) : { k: "name", name: c.binds(key), line: kline, span: kspan }; c.ws();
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
  const line = c.line, start = c.i; const name = c.ident(); if (!name || KEYWORDS.has(name)) c.fail("a name to bind"); c.binds(name!);
  return { k: "name", name: name!, line, span: [start, c.i] };
}
/** Each name a pattern binds, with its projection of `base` (a default applies when the field is `undefined`, as in JS).
 *  An object rest is `omit` of the named keys: Solid's live view in reactive scope, a copy of it when `snap` (a `let`). */
function expandPattern(pat: Pat, base: Expr, out: { name: string; e: Expr; line: number; span?: [number, number] }[], snap = false) {
  const dfl = (v: Expr, d?: Expr): Expr => d ? { k: "if", c: { k: "bin", op: "==", l: v, r: { k: "lit", v: undefined } }, t: d, f: v } : v;
  if (pat.k === "name") out.push({ name: pat.name, e: base, line: pat.line, span: pat.span });
  else if (pat.k === "obj") {
    for (const p of pat.props) expandPattern(p.pat, dfl(/^[A-Za-z_$][\w$]*$/.test(p.key) ? { k: "member", o: base, p: p.key } : { k: "index", o: base, i: { k: "lit", v: p.key } }, p.dflt), out, snap);
    if (pat.rest) { const o: Expr = { k: "omit", e: base, keys: pat.props.map(p => p.key) }; expandPattern(pat.rest, snap ? { k: "rec", fields: [{ spread: o }] } : o, out, snap); }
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
  for (; j < c.src.length; j++) { const ch = c.src[j]; if (ch === "{" || ch === "[") depth++; else if (ch === "}" || ch === "]") { depth--; if (depth === 0) break; } else if (ch === "\"" || ch === "'") { const q = ch; for (j++; j < c.src.length && c.src[j] !== q && c.src[j] !== "\n"; j++) if (c.src[j] === "\\") j++; } else if (ch === "\n" || ch === "<" || ch === "`") return false; }
  const rest = c.src.slice(j + 1);
  return /^[ \t]*=(?![=>])/.test(rest);
}
/** RG-4b: `{ a, b } = e` is one equation per name, each a projection of `e` that keeps updating. */
function parseDestructuringDecl(c: Cursor): Decl[] {
  const line = c.line, start = c.i;
  const pat = parsePattern(c); c.ws(); c.expect("="); c.ws();
  { const m = JS_APIS.exec(c.src.slice(c.i).split("\n", 1)[0]); if (m?.index === 0 && !c.imported.has(m[1])) c.fail("a hook's pair is not .rx"); }   // `[n, setN] = createSignal(0)`: JS_API's hint — unless the module imports that name from a declared JS module (`[todos, setTodos] = createStore(…)`, MO-10i)
  let base = parseExpr(c);
  const out: Decl[] = [];
  if (!isPath(base)) { const t = `$$${++c.temps}`; out.push(ex(start, { k: "eq", name: t, e: base, line }, c)); base = { k: "id", name: t }; }
  const names: { name: string; e: Expr; line: number; span?: [number, number] }[] = []; expandPattern(pat, base, names);
  for (const n of names) out.push(at({ k: "eq", name: n.name, e: n.e, line: n.line }, n.span));
  return out;
}
/** One declaration, or the several a destructuring declares. */
function parseDecls1(c: Cursor): Decl[] { c.ws(); return destructuringAhead(c) ? parseDestructuringDecl(c) : [parseDecl(c)]; }

/** An argument of a call or of `new`: an expression, or a spread of one (R10-3, 2026-12-05: `Math.max(...xs)`, `new
 *  SortAll(...lists)`; which calls take one is the checker's, AC-1f). */
function parseArg(c: Cursor): Expr { const s0 = c.i; if (c.eat("...")) { c.ws(); return ex(s0, { k: "spread", e: parseExpr(c) }, c); } return parseExpr(c); }
function parseDecl(c: Cursor): Decl { c.ws(); const start = c.i; return ex(start, parseDeclAt(c), c); }
function parseDeclAt(c: Cursor): Decl {
  c.ws();
  const line = c.line;
  if (c.keyword("export")) { c.ws();
    if (c.keyword("default")) { c.ws(); const d = parseDecl(c); if (d.k !== "component") c.fail("export default: only a component is a module's default export (the app's entry, MO-1c)"); d.exported = true; d.isDefault = true; d.line = line; return d; }
    if (c.eat("{")) {   // MO-6e (2026-11-26): `export { a, b as c } from "./m.rx"`, a re-export: what the module names is the declaring module's
      c.ws(); const names: { name: string; alias: string }[] = [];
      while (!c.startsWith("}")) { const name = c.ident() ?? c.fail("export name"); c.ws(); let alias = name; if (c.keyword("as")) { c.ws(); alias = c.bound("alias"); c.ws(); } c.binds(alias); names.push({ name, alias }); c.imported.add(alias); if (!c.eat(",")) break; c.ws(); }
      c.expect("}"); c.ws();
      if (!c.keyword("from")) c.fail("export { … } from \"./m.rx\": a module re-exports what another declares (a name of its own is exported where it is declared, `export fn f`)"); c.ws();
      const from = parsePrimary(c); if (from.k !== "lit" || typeof from.v !== "string") c.fail("module path");
      if (!/\.rx$/.test(from.v)) c.fail(`export { … } from ${JSON.stringify(from.v)}: a re-export names an .rx module — what a JavaScript module exports is declared by a declaration file, and imported where it is used, \`import { ${names.map(n => n.name === n.alias ? n.name : `${n.name} as ${n.alias}`).join(", ")} } from ${JSON.stringify(from.v)}\``);   // (re-check 10's A: it printed no spelling)
      return { k: "import", names, from: from.v, pure: false, line, reexport: true };
    }
    // a declaration starts at its `export` (2026-11-29, rsvelte P4: the crate's line is its span's start)
    const d = parseDecl(c); if (d.k === "import" || d.k === "effect" || d.k === "provide") c.fail("export of a non-declaration"); (d as { exported?: boolean }).exported = true; d.line = line; return d; }
  if (c.keyword("import")) {                                           // 07 §1: `import pure? { a, b as c } from "m"` / `import X from "m"`
    c.ws();
    if (c.peek() === '"' || c.peek() === "'") {                                         // 07 §1a: `import "./styles.css"`, for its effect (a stylesheet, a polyfill)
      const from = parsePrimary(c); if (from.k !== "lit" || typeof from.v !== "string") c.fail("module path");
      if (/\.rx$/.test(from.v)) c.fail(`import ${JSON.stringify(from.v)}: an .rx module is imported for what it exports, \`import { … } from ${JSON.stringify(from.v)}\``);
      return { k: "import", names: [], from: from.v, pure: false, line };
    } const side = /^(server|client)\s+(pure\b|\{)/.test(c.src.slice(c.i)) ? (c.keyword("server") ? "server" as const : (c.keyword("client"), "client" as const)) : undefined; c.ws();   // 12 SF-5: `import server pure { q }`
    const pure = c.keyword("pure"); c.ws();
    // MO-15f (2026-12-01): \`import reads { f } from "m"\` — what the import calls writes nothing (R-io-5); a word only before
    // the braces or a default import's name, so \`import reads from "m"\` is a default import named reads
    const reads = !pure && /^reads[^\S\ufeff]+(?:\{|[A-Za-z_$][\w$]*\s*(?:,|from\b))/.test(c.src.slice(c.i)) && c.keyword("reads"); if (reads) c.ws();   // (no byte-order mark after the word: the crate's `reads_word` trims as Rust does)
    const names: { name: string; alias: string }[] = [];
    let ns: string | undefined;
    if (c.eat("*")) {   // MO-6d: `import * as Select from "m"`: a namespace, named only as the first part of a tag or of a type, `<Select.Item>`
      c.ws(); if (!c.keyword("as")) c.fail("import * as Name"); c.ws(); ns = c.bound("namespace name");
      // (2026-12-01, the sixth review's a01: `import * as v from "valibot"`, `v.object(…)`) a namespace names a module's
      // components and types, not its values: the named import to write, of what this module calls
      if (!/^[A-Z]/.test(ns)) { const cap = ns[0].toUpperCase() + ns.slice(1), from = /^\s*from\s*["']([^"']+)["']/.exec(c.src.slice(c.i))?.[1] ?? "…";
        const used: string[] = []; for (const m of c.src.matchAll(new RegExp(`(?:^|[^A-Za-z0-9_$.])${ns.replace(/\$/g, "\\$")}\\.([A-Za-z_$][A-Za-z0-9_$]*)`, "g"))) if (!used.includes(m[1])) used.push(m[1]);
        // (2026-12-02, the cold start's U1: valibot's `email` beside the program's `source email`) a name the module declares
        // too is imported under the namespace's prefix, so the import pasted as printed binds nothing twice
        const esc = (n: string) => n.replace(/\$/g, "\\$");
        const taken = (n: string) => new RegExp(`(?:^|[^A-Za-z0-9_$.])(?:source|let|const|fn|action|component)\\s+(?:draft\\s+)?${esc(n)}(?![A-Za-z0-9_$])|^[ \\t]*${esc(n)}[ \\t]*(?::[^=\\n]*)?=[^=]`, "m").test(c.src);
        const renamed = used.filter(taken).map(n => [n, ns + n[0].toUpperCase() + n.slice(1)]);
        const list = used.map(n => { const r = renamed.find(x => x[0] === n); return r ? `${n} as ${r[1]}` : n; });
        const also = renamed.length ? ` — ${renamed.map(r => r[0]).join(", ")} ${renamed.length > 1 ? "are names" : "is a name"} this module declares too, so ${renamed.length > 1 ? "they are" : "it is"} imported as ${renamed.map(r => r[1]).join(", ")}, and called so` : "";
        c.fail(`import * as ${ns}: a namespace names a module's components and types, applied as <${cap}.Item> and written ${cap}.Opt (with a capital, as the components it holds are) — not the values it exports: import what this module calls by name, and call it so, \`import { ${list.length ? list.join(", ") : "…"} } from "${from}"\`${also} (\`import pure { … }\` for what only computes: the word is said name by name, 09 MO-6d)`); }
      c.binds(ns); c.imported.add(ns);
    }
    const braced = () => { c.ws(); while (!c.startsWith("}")) { const name = c.ident() ?? c.fail("import name"); c.ws(); let alias = name; if (c.keyword("as")) { c.ws(); alias = c.bound("alias"); c.ws(); } c.binds(alias); names.push({ name, alias }); c.imported.add(alias); if (!c.eat(",")) break; c.ws(); } c.expect("}"); };
    if (ns === undefined && c.eat("{")) braced();
    else if (ns === undefined) {
      const name = c.bound("import name"); names.push({ name: "default", alias: name }); c.imported.add(name);
      // R10-3 (2026-12-05, re-check 10): `import dayjs, { Dayjs } from "dayjs"` — a default and named exports in one
      // import, as JavaScript writes it: the same import as `import { default as dayjs, Dayjs }`
      c.ws(); if (c.eat(",")) { c.ws();
        if (c.eat("{")) braced();
        else if (c.startsWith("*")) { const rest = /^\*\s*as\s+([A-Za-z_$][\w$]*)\s*from\s*(["'][^"']*["'])/.exec(c.src.slice(c.i)); c.fail(`import ${name}, * as …: a default and a namespace are imported apart, on two lines — \`import ${name} from ${rest?.[2] ?? '"…"'}\` and \`import * as ${rest?.[1] ?? "Ns"} from ${rest?.[2] ?? '"…"'}\` (09 MO-6d)`); }
        else c.fail(`import ${name}, …: after a default import's name comes the record of the module's other names, \`import ${name}, { a, b } from "m"\``); }
    }
    c.ws(); if (!c.keyword("from")) c.fail("from"); c.ws();
    const from = parsePrimary(c); if (from.k !== "lit" || typeof from.v !== "string") c.fail("module path");
    const save = c.i; c.ws(false);
    if (reads && /\.rx$/.test(from.v as string)) c.fail(`import reads … from ${JSON.stringify(from.v)}: \`reads\` is said of JavaScript; an .rx module's signature says what each export does (MO-4)`);
    const sd = { ...(side ? { side } : {}), ...(isPrelude(from.v as string) ? { prelude: true } : {}), ...(ns ? { ns } : {}), ...(reads ? { reads: true as const } : {}) };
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
    c.ws(); const name = c.ident() ?? c.fail("type name"); c.ws(); typeParams(c); c.ws();   // 07 §2: `type Item<T> = …`, TypeScript's text
    if (c.eat("=")) { c.ws(); parseType(c, false, true); } else { c.expect("{"); c.i = closes(c.src, c.i - 1) ?? c.src.length; }
    return { k: "typedecl", name, line, text: c.src.slice(t0, c.i) };
  }
  if (c.keyword("source")) {
    c.ws(); const name = c.bound("source name"); const tk = splitKey(optType(c)); const type = tk.type; c.ws();
    let key: string | undefined = tk.key;
    if (/^key\s+[A-Za-z_$][\w$]*\s*(=|:=)[^=>]/.test(c.src.slice(c.i))) { c.keyword("key"); c.ws(); key = c.ident() ?? c.fail("key name"); c.ws(); }   // ST-4a on a source
    if (c.eat(":=")) { c.ws(); return { k: "source", name, init: parseExpr(c), line, type, key }; }
    c.expect("="); c.ws();
    return { k: "source", name, init: parseExpr(c), line, question: true, type, key };   // ST-5: a source with a standing question
  }
  if (c.keyword("effect")) {
    c.ws(); c.expect("("); c.ws();
    const inputs: Expr[] = [];
    while (!c.startsWith(")")) { inputs.push(parseExpr(c)); c.ws(); if (!c.eat(",")) break; c.ws(); }
    c.expect(")"); c.ws();
    return { k: "effect", inputs, body: parseBlock(c), line };
  }
  if (c.keyword("deferred")) {
    c.ws(); const name = c.bound("deferred name"); const type = optType(c); c.ws(); c.expect("="); c.ws();
    return { k: "eq", name, e: parseExpr(c), line, deferred: true, type };
  }
  if (c.keyword("action")) {
    c.ws(); const name = c.bound("action name"); c.ws(); c.expect("("); c.ws();
    // AC-1f (2026-11-26): a parameter may be left out, `by?: number`, the last ones (as a fn's, E-9a): it is `undefined` then
    const params: string[] = []; const ptypes: (string | undefined)[] = []; let required: number | undefined;
    while (!c.startsWith(")")) { params.push(c.bound("param")); const opt = c.peek() === "?" && c.eat("?"); if (opt) required ??= params.length - 1; else if (required !== undefined) c.fail("an optional parameter is the last (E-9a): a required one follows"); ptypes.push(optType(c)); c.ws(); if (!c.eat(",")) break; c.ws(); }
    c.expect(")"); const ret = optType(c, true); c.ws();   // AC-1i: `action add(t: string): number { … }` answers at the call
    return { k: "action", name, params, ptypes, ...(required !== undefined ? { required } : {}), ...(ret !== undefined ? { ret } : {}), body: parseBlock(c), line };
  }
  if (/^server\s+(fn|action)\b/.test(c.src.slice(c.i))) {             // 12 SF-1: `server fn f(a) { … }`
    c.keyword("server"); c.ws(); if (c.keyword("action")) c.fail("`server fn` (SF-1: one form — it is io when its body is; there is no `server action`)"); c.keyword("fn");
    c.ws(); const name = c.bound("server function name"); c.ws(); c.expect("("); c.ws();
    const params: string[] = []; const ptypes: (string | undefined)[] = [];
    while (!c.startsWith(")")) { params.push(c.bound("param")); ptypes.push(optType(c)); c.ws(); if (!c.eat(",")) break; c.ws(); }
    c.expect(")"); const ret = optType(c, true); c.ws();
    return { k: "server", name, params, ptypes, ret, body: parseBlock(c), line };
  }
  if (c.keyword("context")) {                                         // RG-7: `context name: [source] Type [= default]`
    c.ws(); const name = c.ident() ?? c.fail("context name"); c.ws(false);
    let type: string | undefined; let source = false;
    if (c.peek() === ":" && c.peek(1) !== "=") { c.i++; c.ws(); source = c.keyword("source"); c.ws(); type = parseType(c, false, true); }   // a function's type is one: `context item: (row: T) => View`
    const save = c.i; c.ws(false);
    if (c.peek() === "=" && c.peek(1) !== "=" && c.peek(1) !== ">") { c.i++; c.ws(); return { k: "context", name, type, source, dflt: parseExpr(c), line }; }
    c.i = save;
    return { k: "context", name, type, source, line };
  }
  if (c.keyword("provide")) { c.ws(); const name = c.ident() ?? c.fail("provide name"); c.ws(); c.expect("="); c.ws(); return { k: "provide", name, e: parseExpr(c), line }; }
  if (c.keyword("fn")) {
    c.ws(); const name = c.bound("fn name"); c.ws(); const tparams = typeParams(c); c.ws(); c.expect("("); c.ws();
    const params: Param[] = [];
    // RG-4b (2026-12-02, rx-remaining B2-1): `fn len({ x, y }: P)` — a parameter destructured, as a component's props are: the
    // parameter is bound to a name of its own (`$$n`), and each name of the pattern is an equation of the body over it
    const pats: [Pat, string][] = [];
    while (!c.startsWith(")")) { const ref = c.keyword("ref"); c.ws(); const pat = !ref && (c.peek() === "{" || c.peek() === "[") ? parsePattern(c) : undefined; const pname = pat ? `$$${++c.temps}` : c.bound("param"); if (pat) pats.push([pat, pname]); const opt = c.peek() === "?" && c.eat("?");   /* E-9a (2026-11-26): a `ref` parameter may be left out too: it reads `undefined` */
      if (!opt && params.some(p => p.opt)) c.fail("an optional parameter is the last (E-9a): a required one follows"); const type = optType(c); params.push({ name: pname, ref, type, ...(opt ? { opt } : {}) }); c.ws(); if (!c.eat(",")) break; c.ws(); }
    c.expect(")"); const ret = optType(c, true); c.ws();
    // (`ref` before a result's type is a declaration's word, of a JavaScript fn's row and of a printed signature: a fn written here answers a value, and what it reads through a `ref` parameter its caller reads)
    if (ret !== undefined && /^ref\s/.test(ret)) c.fail("a fn's result is written as its type, `: number`: `ref` before it is a declaration's word (a `.d.rx` row, a printed signature)");
    const destructured = (): Decl[] => pats.flatMap(([pat, pname]) => { const names: { name: string; e: Expr; line: number; span?: [number, number] }[] = []; expandPattern(pat, { k: "id", name: pname }, names); return names.map(n => at({ k: "eq" as const, name: n.name, e: n.e, line: n.line }, n.span)); });
    if (c.eat("=>")) { c.ws(); return { k: "fn", name, params, decls: destructured(), tail: parseExpr(c), line, ret, ...(tparams ? { tparams } : {}) }; }
    c.expect("{");
    const decls: Decl[] = destructured();
    for (;;) { c.ws(); if (!looksLikeDecl(c)) break; if (c.startsWith("import ")) c.fail(IMPORT_IN_BLOCK); const at = c.i; decls.push(...parseDecls1(c)); c.ws(); c.eat(";"); c.progress(at, "declaration"); }
    c.ws(); const tail = parseExpr(c); c.ws(); c.expect("}");
    return { k: "fn", name, params, decls, tail, line, ret, ...(tparams ? { tparams } : {}) };
  }
  if (c.keyword("component")) {
    c.ws(); const n0 = c.i; const name = c.ident() ?? c.fail("component name");
    if (!/^[A-Z]/.test(name)) { c.i = n0; c.fail(lowerComponent(name)); }   // RG-4a: a tag that begins with a small letter is an element — `<this>`, `<foo>` rendered one in silence (ref/mutants F9)
    c.ws(); const tparams = typeParams(c); c.ws(); c.expect("("); c.ws();   // 07 §2: `component List<T>(…)`
    const sig = c.peek() === "{" ? parsePattern(c) : null;           // RG-4b: `component C({ a, b })` — each name a projection of props
    const noneDeclared = !sig && c.peek() === ")";
    const props = sig || c.peek() === ")" ? "props" : (c.bound("props name")); const propsType = optType(c); c.ws(); c.expect(")"); c.ws(); c.expect("{");   // `component C()`: no props (found by S-ai2-tracker)
    const { decls, body } = parseBlockBody(c);
    if (sig) { const names: { name: string; e: Expr; line: number; span?: [number, number] }[] = []; expandPattern(sig, { k: "id", name: props }, names); decls.unshift(...names.map(n => at({ k: "eq" as const, name: n.name, e: n.e, line: n.line }, n.span))); }
    return { k: "component", name, props, decls, view: body, line, propsType, ...(!sig && props === "props" && noneDeclared ? { noProps: true } : {}), ...(tparams ? { tparams } : {}) };
  }
  const save = c.i;
  const name = c.ident();
  c.ws(false);
  let key: string | undefined; let type: string | undefined;
  if (name && !KEYWORDS.has(name)) { const tk = splitKey(optType(c)); type = tk.type; key = tk.key; c.ws(false); }
  if (name && !KEYWORDS.has(name) && /^key\s+[A-Za-z_$][\w$]*\s*=[^=>]/.test(c.src.slice(c.i))) { c.keyword("key"); c.ws(); key = c.ident() ?? c.fail("key name"); c.ws(false); }   // ST-4: `x key k = e`
  if (name && !KEYWORDS.has(name) && c.peek() === "=" && c.peek(1) !== "=" && c.peek(1) !== ">") {
    c.i++; c.ws();
    return { k: "eq", name: c.binds(name), e: parseSeq(c), line, key, type };
  }
  c.i = save;
  if (c.peekIdent() && /^[A-Za-z_$][A-Za-z0-9_$.\[\]]*\s*:=/.test(c.src.slice(c.i)))
    c.fail("W-2: write in reactive scope (no statement position)");
  c.fail("declaration");
}

export function parseBlock(c: Cursor): Stmt[] {
  c.ws(); c.expect("{"); c.ws();
  const out: Stmt[] = [];
  c.stmtDepth++;
  try {
    while (!c.startsWith("}")) { const at = c.i; out.push(parseStmt(c), ...c.pendingStmts.splice(0)); c.ws(); c.eat(";"); c.ws(); c.progress(at, "expression"); }
  } finally { c.stmtDepth--; }
  c.expect("}");
  return out;
}

export function parseStmts(src: string): Stmt[] {
  src = lineEnds(src);
  const c = new Cursor(src);
  c.known = { has: () => true } as unknown as Set<string>;             // the scope is not in sight: a comparison
  c.stmtDepth = 1;                                                     // a handler's statements
  const out: Stmt[] = [];
  c.ws();
  while (!c.eof()) { const at = c.i; out.push(parseStmt(c), ...c.pendingStmts.splice(0)); c.ws(); c.eat(";"); c.ws(); c.progress(at, "expression"); }
  return out;
}

/** 07 §5 (2026-11-29): a `switch`, as the statements it is — what it compares (a path as it is, anything else bound once to
 *  `$$n`, as a destructuring's value is), then `if (d == a || d == b) { … } else if … else { default }`: `==` is
 *  `===`, as a case's comparison is (E-6), the first case that matches runs, and `default` is the `else`, wherever it is
 *  written. The crate's `switch_stmts`, step for step. */
function switchStmts(c: Cursor, start: number, e: Expr, groups: { tests: Expr[]; dflt: boolean; body: Stmt[] }[]): Stmt {
  const out: Stmt[] = []; let base = e;
  if (!isPath(e)) { const t = `$$${++c.temps}`; out.push(ex(start, { k: "let", name: t, e }, c)); base = { k: "id", name: t }; }
  const copy = (x: Expr): Expr => { const y: Expr = x.k === "member" ? { ...x, o: copy(x.o) } : { ...x }; return spanned(y, x); };
  // the comparisons are the compiler's, with no span of their own (CP-8a: what it compares is at the head, each case's value at its label)
  const cond = (ts: Expr[]): Expr => ts.map((t): Expr => ({ k: "bin", op: "==", l: copy(base), r: t })).reduce((l, r) => ({ k: "bin", op: "||", l, r }));
  const d = groups.find(g => g.dflt); let tail: Stmt[] = d ? d.body : [];
  for (const g of [...groups].reverse()) { if (g.dflt || !g.tests.length) continue; const st: Stmt = { k: "sif", c: cond(g.tests), t: g.body, f: tail, line: c.lineAt[start] }; SPANS.set(st, [start, c.i]); tail = [st]; }
  out.push(...tail);
  if (!out.length) out.push(ex(start, { k: "expr", e: base === e ? e : { k: "id", name: (base as { name: string }).name } }, c));   // a `switch` with no case: what it compares, read
  c.pendingStmts.push(...out.slice(1)); return out[0];
}
/** A statement, with the line it starts on (2026-11-22): what a diagnostic about one statement of a long body is placed
 *  on — the `await` an advice is about, not the action's first line. A destructuring's names are each on their own line
 *  (the crate's line is its span's start: the name's). */
function parseStmt(c: Cursor): Stmt {
  c.ws();
  const line = c.line, had = c.pendingStmts.length, start = c.i;
  const s = parseStmt0(c); if (!SPANS.has(s)) SPANS.set(s, [start, c.i]);
  s.line ??= line;
  for (const p of c.pendingStmts.slice(had)) p.line ??= line;
  return s;
}
function parseStmt0(c: Cursor): Stmt {
  c.ws(); const start = c.i;
  // 07 §5 (2026-11-29; the second review's N9): `break` and `continue` standing alone were read as names, and refused as
  // ones that are not declared
  { const m = /^(break|continue)\s*(;|\}|\n|$)/.exec(c.src.slice(c.i)); if (m) c.fail(m[1] === "break" ? "`break` leaves a loop, and a loop of .rx runs each of its turns (07 §5: `break` is the last statement of a `switch`'s case, and no other jump): put what the rest of the turns do under a condition (`let done = false`, then `if (!done) { … done := true }`), or ask the list for what the loop looks for (`xs.find(…)`, `xs.some(…)`, `xs.findIndex(…)`)" : "`continue` skips the rest of a turn, and .rx has no jump in a loop (07 §5): put the rest of the turn under the condition, `if (…) { … }`"); }
  {                                                                    // a word of the language that a declaration took as a name (`source on := false`) is written as any name is: no statement has `:=` right after its word
    const at = c.i; const name = c.ident();
    if (name && KEYWORDS.has(name) && !["true", "false", "undefined", "null"].includes(name)) { c.ws(false); if (c.eat(":=")) { c.ws(); return { k: "write", target: { name, path: [], ctx: false }, e: parseExpr(c) }; } }
    c.i = at;
  }
  if (c.keyword("guess")) {
    c.ws(); const name = c.ident() ?? c.fail("target"); const path: Target["path"] = [];
    for (;;) { if (c.eat(".")) path.push(c.ident() ?? c.fail("member")); else if (c.eat("[")) { c.ws(); path.push(parseExpr(c)); c.ws(); c.expect("]"); } else break; }
    c.ws(); c.expect(":="); c.ws(); return { k: "optimistic", target: { name, path }, e: parseExpr(c) };
  }
  if (c.keyword("refresh")) { c.ws(); return { k: "refresh", name: c.ident() ?? c.fail("name") }; }
  if (c.keyword("affects")) { c.ws(); return { k: "affects", name: c.ident() ?? c.fail("name") }; }
  if (c.keyword("action")) { c.ws(); return { k: "action", body: parseBlock(c) }; }
  if (c.keyword("let") || c.keyword("const")) { c.ws();
    if (c.peek() === "{" || c.peek() === "[") {                      // 07 §5: a destructuring local — each name a snapshot, as in JS
      const pat = parsePattern(c); c.ws(); c.expect("="); c.ws();
      let base = parseExpr(c); const out: Stmt[] = [];
      if (!isPath(base)) { const t = `$$${++c.temps}`; out.push(ex(start, { k: "let", name: t, e: base }, c)); base = { k: "id", name: t }; }
      const names: { name: string; e: Expr; line: number; span?: [number, number] }[] = []; expandPattern(pat, base, names, true);
      for (const n of names) out.push(at({ k: "let", name: n.name, e: n.e, line: n.line }, n.span));   // each on its name's line, as a destructuring declaration's equations (2026-11-29)
      if (!out.length) c.fail("a destructuring that binds nothing");
      c.pendingStmts.push(...out.slice(1)); return out[0];
    }
    const name = c.bound("let name"); const type = optType(c); c.ws(); c.expect("="); c.ws(); return { k: "let", name, e: parseExpr(c), type }; }
  const tryLine = c.line;
  if (c.keyword("try")) {                                              // AC-7
    c.ws(); const body = parseBlock(c); c.ws();
    let catchName: string | undefined, handler: Stmt[] | undefined, fin: Stmt[] | undefined;
    let catchClasses: string[] | undefined;
    if (c.keyword("catch")) { c.ws(); if (c.eat("(")) { c.ws(); catchName = c.bound("catch name"); c.ws(false); if (c.eat(":")) catchClasses = parseClasses(c); c.ws(); c.expect(")"); } c.ws(); handler = parseBlock(c); c.ws(); }
    // (round H, re-check 18's c08: a second \`catch\` read on as the body went on, and failed inside it with no fix)
    if (handler && /^catch(?![\w$])/.test(c.src.slice(c.i))) c.fail(secondCatch(tryLine, c.line));
    if (c.keyword("finally")) { c.ws(); fin = parseBlock(c); }
    if (!handler && !fin) c.fail("catch or finally");
    return { k: "try", body, catchName, catchClasses, handler, fin };
  }
  if (c.form("throw")) { c.ws(); return { k: "throw", e: parseExpr(c) }; }
  if (c.keyword("return")) { c.ws(false); if (c.peek() === "}" || c.peek() === ";" || c.peek() === "\n" || c.eof()) return { k: "return" }; return { k: "return", e: parseExpr(c) }; }
  if (c.keyword("if")) {                                               // imperative `if (c) { … } else { … }`
    c.ws(); c.expect("("); c.ws(); const cond = parseExpr(c); c.ws(); c.expect(")"); c.ws();
    const t = c.peek() === "{" ? parseBlock(c) : [parseStmt(c), ...c.pendingStmts.splice(0)]; c.ws();
    let f: Stmt[] = [];
    if (c.keyword("else")) { c.ws(); f = c.peek() === "{" ? parseBlock(c) : [parseStmt(c), ...c.pendingStmts.splice(0)]; }
    return { k: "sif", c: cond, t, f };
  }
  if (/^for\s*\(\s*(const|let)\b/.test(c.src.slice(c.i)) && c.keyword("for")) {                                              // 07 §5: `for (const x of e) { … }` — a loop over what `e` holds now, its body imperative scope
    c.ws(); c.expect("("); c.ws();
    c.keyword("const") || c.keyword("let");
    c.ws(); const name = c.bound("loop variable"); c.ws();
    if (!c.keyword("of")) c.fail("`of`: the loop of imperative scope is `for (const x of e) { … }`");
    c.ws(); const e = parseExpr(c); c.ws(); c.expect(")"); c.ws();
    return { k: "for", name, e, body: parseBlock(c) };
  }
  if (/^switch\s*\(/.test(c.src.slice(c.i)) && c.keyword("switch")) {   // 07 §5 (2026-11-29): JavaScript's `switch`, read as the `if … else if …` it is
    c.ws(); c.expect("("); c.ws(); const e = parseExpr(c); c.ws(); c.expect(")"); c.ws(); c.expect("{"); c.ws();
    const groups: { tests: Expr[]; dflt: boolean; body: Stmt[] }[] = []; let tests: Expr[] = [], dflt = false, dflts = 0;
    const label = () => /^(case\b|default\s*:)/.test(c.src.slice(c.i));
    c.stmtDepth++;
    try {
      while (!c.startsWith("}")) {
        if (c.keyword("case")) { c.ws(); tests.push(parseExpr(c)); c.ws(); }
        else if (c.keyword("default")) { if (++dflts > 1) c.fail("a `switch` has one `default` (07 §5)"); dflt = true; c.ws(); }
        else c.fail("`case …:` or `default:` — the clauses of a `switch` (07 §5)");
        c.expect(":"); c.ws();
        const body: Stmt[] = []; let broke = false;
        const read = (ends: () => boolean): void => {
          while (!ends()) {
            if (/^break\b/.test(c.src.slice(c.i))) { c.keyword("break"); c.ws(false); c.eat(";"); c.ws(); if (!ends()) c.fail("`break` ends a case, as its last statement: a `switch` of .rx has no other jump (07 §5)"); broke = true; return; }
            const at = c.i; body.push(parseStmt(c), ...c.pendingStmts.splice(0)); c.ws(); c.eat(";"); c.ws(); c.progress(at, "expression");
          }
        };
        if (c.peek() === "{") { c.i++; c.ws(); read(() => c.startsWith("}")); c.expect("}"); c.ws(); c.eat(";"); c.ws(); }   // a case's statements in braces, `case "a": { … }`
        if (!broke) read(() => c.startsWith("}") || label());
        const last = body[body.length - 1];
        if (body.length && !broke && last.k !== "return" && last.k !== "throw" && !c.startsWith("}")) c.fail("this case runs on into the next, as JavaScript's does: end it with `break` (or `return`, `throw`) — a `switch` of .rx goes on only from an empty case (`case \"a\": case \"b\": …`) (07 §5)");
        if (body.length || broke || c.startsWith("}")) { groups.push({ tests, dflt, body }); tests = []; dflt = false; }
      }
    } finally { c.stmtDepth--; }
    c.expect("}");
    return switchStmts(c, start, e, groups);
  }
  // write?  target := expr  // write?  target := expr
  const save = c.i;
  let name = c.ident();
  let ctx = false;
  if (name === "use") { c.ws(); name = c.ident() ?? c.fail("provision name"); ctx = true; }   // `use p := e`: a write through a provision (O-4, RG-7)
  if (name && (!KEYWORDS.has(name) || ctx || c.peek() === ".")) {
    const path: Target["path"] = [];
    for (;;) {
      if (c.eat(".")) path.push(c.ident() ?? c.fail("member"));
      else if (c.eat("[")) { c.ws(); path.push(parseExpr(c)); c.ws(); c.expect("]"); }
      else break;
    }
    c.ws(false);
    if (c.eat(":=")) { c.ws(); return { k: "write", target: { name, path, ctx }, e: parseExpr(c) }; }
  }
  c.i = save;
  return { k: "expr", e: parseExpr(c) };
}

// ---- expressions ----
/** 07 §3: JavaScript's comma operator, `a, b` — where a comma separates nothing else: in parentheses and an equation's
 *  whole right side. Both are evaluated, in order; the value is the last. */
export function parseSeq(c: Cursor): Expr {
  let e = parseExpr(c); const start = spanOf(e)?.[0] ?? c.i;
  for (;;) {
    const save = c.i; c.ws(false);
    if (!c.eat(",")) { c.i = save; return e; }
    c.ws(); e = ex(start, { k: "bin", op: ",", l: e, r: parseExpr(c) }, c);
  }
}
/** An expression, with any trailing `catch (x: A | B) => alt` (R-f-4): looser than every operator, so the conditional's arms stop before it. */
export function parseExpr(c: Cursor): Expr {
  let e = parseExprNoCatch(c); const start = spanOf(e)?.[0] ?? c.i;
  for (;;) {
    const save = c.i; c.ws();
    if (!c.keyword("catch")) { c.i = save; return e; }
    c.ws(); let name: string | undefined, classes: string[] | undefined;
    if (c.eat("(")) { c.ws(); name = c.bound("catch name"); c.ws(false); if (c.eat(":")) classes = parseClasses(c); c.ws(); c.expect(")"); c.ws(); }
    c.expect("=>"); c.ws();
    e = ex(start, { k: "catch", e, name, classes, alt: parseExprNoCatch(c) }, c);
  }
}
function parseExprNoCatch(c: Cursor): Expr {
  c.ws(); const start = c.i;
  if (c.startsWith("draft") && /^draft\s*\(/.test(c.src.slice(c.i)) && (() => {   // ST-3: `draft(e) { d.k := v }` — contextual: only with a block after the parens
    let i = c.i + 5, depth = 0; while (i < c.src.length) { const ch = c.src[i]; if (ch === "(") depth++; else if (ch === ")") { depth--; if (depth === 0) break; } i++; }
    return /^\s*\{/.test(c.src.slice(i + 1));
  })()) {
    c.keyword("draft"); c.ws(); c.expect("("); c.ws(); const seed = parseExpr(c); c.ws(); c.expect(")"); c.ws();
    const was = c.stmtDepth; c.stmtDepth = -1; let body: Stmt[]; try { body = parseBlock(c); } finally { c.stmtDepth = was; }   // a draft block is reactive scope: no `as` (07 §2)
    return ex(start, { k: "draft", seed, body }, c);
  }
  {                                                                   // 07 §3: TS arrow functions, verbatim — `x => e`, `(a, b) => e`
    const save = c.i; const params: string[] = []; const ptypes: (string | undefined)[] = []; let ok = false;
    if (c.peek() === "(") { c.i++; c.ws(); ok = true; while (!c.startsWith(")")) { const id = c.ident(); if (!id) { ok = false; break; } params.push(id); c.ws(); if (c.startsWith(":") && !c.startsWith(":=")) { c.i++; c.ws(); let t: string; try { t = parseType(c, false, true).trim(); /* a `=>` in it is a function type's (`(g: () => string) => g()`): the arrow's own follows the list's `)` */ } catch (e) { if (!(e instanceof ParseError)) throw e; ok = false; break; } if (!t) { ok = false; break; } ptypes.push(t); c.ws(); } else ptypes.push(undefined); /* `:=` is a write, not a type */ if (!c.eat(",")) break; c.ws(); } if (ok && c.eat(")")) { c.ws(false); ok = c.startsWith("=>"); } else ok = false; }
    else { const id = c.ident(); if (id && !KEYWORDS.has(id)) { params.push(id); c.ws(false); ok = c.startsWith("=>"); } }
    if (ok) {
      const dup = params.find((p, i) => params.indexOf(p) < i); if (dup !== undefined) { c.i = save; c.fail(`\`${dup}\` names two parameters of one arrow: JavaScript refuses it (07 §3)`); }
      params.forEach(p => c.binds(p)); c.expect("=>"); c.ws();
      // 07 §3: braces after `=>` are a block, as in JavaScript: `() => {}` does nothing and answers undefined (in either
      // scope: no statement in it); braces that hold only names are a block that answers nothing there and a record to a
      // reader who meant `({ a })` — refused, with both spellings
      const nm = /^\{[\s,]*(?:[A-Za-z_$][A-Za-z0-9_$]*(?:[\s,]+|(?=\})))*\}/.exec(c.src.slice(c.i));
      if (nm) {
        const words = nm[0].replace(/^\{|\}$/g, "").split(/[\s,]+/).filter(Boolean);
        if (!words.length) { c.i += nm[0].length; return ex(start, { k: "fn", params, body: { k: "lit", v: undefined }, ...(ptypes.some(Boolean) ? { ptypes } : {}) }, c); }
        if (!words.some(w => KEYWORDS.has(w))) c.fail(`\`{ ${words.join(", ")} }\` after \`=>\` is a block in JavaScript, which answers nothing: a record is written in parentheses, \`=> ({ ${words.join(", ")} })\` (07 §3)`);
      }
      if (c.peek() === "{") {                                        // `=> { … }`: a statement body (imperative scope) unless it reads as a record literal
        const at = c.i; let blockErr: ParseError | undefined;
        try { const stmts = parseBlock(c); if (stmts.some(st => !(st.k === "expr" && st.e.k === "id"))) return ex(start, { k: "fn", params, body: { k: "lit", v: undefined }, stmts, ...(ptypes.some(Boolean) ? { ptypes } : {}) }, c); } catch (e) { if (!(e instanceof ParseError)) throw e; blockErr = e; }
        c.i = at;
        // 07 §3: a body that is neither a block nor a record is refused by the reading that went further — a handler's
        // `let k = 1` then `n++` is the block's `++`, not the record's `let` (solidjs/reactivescript#98)
        if (blockErr) { try { return ex(start, { k: "fn", params, body: parseExpr(c), ...(ptypes.some(Boolean) ? { ptypes } : {}) }, c); } catch (e) { if (e instanceof ParseError && (e.at ?? 0) > (blockErr.at ?? 0)) throw e; if (e instanceof ParseError) throw blockErr; throw e; } }
      }
      return ex(start, { k: "fn", params, body: parseExpr(c), ...(ptypes.some(Boolean) ? { ptypes } : {}) }, c);   // 07 §3: `(v: string) => …`, the type is TypeScript's
    }
    c.i = save;
  }
  if (c.keyword("fn")) {
    c.ws(); c.expect("("); c.ws(); const params: string[] = [];
    while (!c.startsWith(")")) { params.push(c.bound("param")); c.ws(); if (!c.eat(",")) break; c.ws(); }
    c.expect(")"); c.ws(); c.expect("=>"); c.ws();
    return ex(start, { k: "fn", params, body: parseExpr(c) }, c);
  }
  const cond = parseCoalesce(c);
  c.ws(false);
  if (c.startsWith(":=")) c.fail("W-2: write in reactive scope (no statement position)");   // U: the grammar has no position for a write here
  ternaryContinues(c);
  if (c.peek() === "?" && c.peek(1) !== ".") {                         // E-11: `c ? a : b`, TS verbatim (ruled 2026-10-22: the only spelling)
    c.i++; c.ws(); const t = parseExprNoCatch(c); c.ws(); c.expect(":"); c.ws(); const f = parseExprNoCatch(c);
    return ex(spanOf(cond)?.[0] ?? start, { k: "if", c: cond, t, f }, c);
  }
  return cond;
}

/** 07 §3: JavaScript's binary operators, loosest first (`??` is read apart: it does not mix with `||` and `&&`). An
 *  operator is not read where a longer one is written (`<` in `<<`, `&` in `&&`, `*` in `**`). */
const LEVELS: string[][] = [["||"], ["&&"], ["|"], ["^"], ["&"], ["===", "!==", "==", "!="], ["<=", ">=", "<", ">"], [">>>", "<<", ">>"], ["+", "-"], ["*", "/", "%"]];
const BITOR = 2;
const OP_ALIAS: Record<string, string> = { "===": "==", "!==": "!=" };
/** `??` and the operators below it: `a ?? b` mixed with `||` or `&&` is refused unless one side is in parentheses, as
 *  JavaScript refuses it. */
function parseCoalesce(c: Cursor): Expr {
  let l = parseBin(c, 0); const start = spanOf(l)?.[0] ?? c.i;
  const mixed = (e: Expr) => e.k === "bin" && (e.op === "||" || e.op === "&&") && !c.parened.has(e);
  for (;;) {
    c.ws(false);
    if (!(c.startsWith("??") && !c.startsWith("??="))) return l;
    if (mixed(l)) c.fail("`??` beside `||` or `&&` needs parentheses, as in JavaScript: `(a || b) ?? c` or `a || (b ?? c)` (07 §3)");
    c.i += 2; c.ws();
    const r = parseBin(c, BITOR); c.ws(false);
    if ((c.startsWith("||") || c.startsWith("&&")) && !c.startsWith("||=") && !c.startsWith("&&=")) c.fail("`??` beside `||` or `&&` needs parentheses, as in JavaScript: `(a ?? b) || c` or `a ?? (b || c)` (07 §3)");
    l = ex(start, { k: "bin", op: "??", l, r }, c);
  }
}
function parseBin(c: Cursor, lvl: number): Expr {
  if (lvl >= LEVELS.length) return parseExp(c);
  let l = parseBin(c, lvl + 1); const start = spanOf(l)?.[0] ?? c.i;
  for (;;) {
    c.ws(false);
    const op = LEVELS[lvl].find(o => c.startsWith(o) && !(o === "-" && c.peek(1) === ">") && !(o.length === 1 && ["|", "&", "*"].includes(o) && c.peek(1) === o) && !(o === "<" && c.peek(1) === "<") && !(o === ">" && c.peek(1) === ">"));
    const word = !op && LEVELS[lvl][0] === "<=" ? ["instanceof", "in"].find(w => c.startsWith(w) && !/^[A-Za-z0-9_$]$/.test(c.peek(w.length))) : undefined;   // `in` and `instanceof`, words, beside the comparisons
    if (word) { c.i += word.length; c.ws(); l = ex(start, { k: "bin", op: word, l, r: parseBin(c, lvl + 1) }, c); continue; }
    // 07 §2 (2026-11-29): `e as T` in imperative scope — TypeScript's, read by the projection alone: the tree holds `e`
    // (re-check 16, app c01: …and on a list, a record or a literal written out, wherever it is written — `["todo", "done"] as
    // Col[]`, `as const` — which says the type of a value the program makes there and changes nothing that runs)
    if (LEVELS[lvl][0] === "<=" && (c.stmtDepth > 0 || l.k === "arr" || l.k === "rec" || l.k === "lit") && c.startsWith("as") && /^\s/.test(c.peek(2)) && !c.src.slice(c.i + 2).trimStart().startsWith("=")) {
      c.i += 2; c.ws(false); const t = parseAsType(c); const was = CASTS.get(l); CASTS.set(l, was === undefined ? t : `${was} as ${t}`); continue;
    }
    if (!op) return l;
    if ((op === "+" || op === "-") && c.peek(1) === op) c.fail(`\`${op}${op}\` after an operand is the update operator, which .rx removes (07 §3) — not two signs, which are \`a ${op} ${op}b\``);
    c.i += op.length; c.ws();
    l = ex(start, { k: "bin", op: OP_ALIAS[op] ?? op, l, r: parseBin(c, lvl + 1) }, c);
  }
}
/** 07 §2 (2026-11-29): the type after `as` — names with their dots and type arguments, `[]`, unions and intersections of
 *  them, literal types, `const`, a parenthesized type: what TypeScript reads there, up to the first token that is not a
 *  type's (`)`, `,`, `&&`, an operator, a line's end). The crate's `parse_as_type`. */
function parseAsType(c: Cursor): string {
  const start = c.i;
  const fail = () => c.fail("the type after `as`: a name, `T[]`, `A | B`, a literal type, `const` (07 §2)");
  const atom = (): void => {
    c.ws(false); const ch = c.peek();
    if (ch === "(") { const end = closes(c.src, c.i); if (end === undefined) fail(); c.i = end!; }
    else if (ch === "'" || ch === '"' || ch === "`") c.i = tokenEnd(c.src, c.i);
    else if (/[0-9-]/.test(ch)) { c.i++; while (/[0-9.]/.test(c.peek())) c.i++; }
    else {
      const w = c.ident() ?? fail();
      if (w === "keyof" || w === "typeof" || w === "readonly") { atom(); return; }
      while (c.peek() === ".") { c.i++; c.ident() ?? fail(); }
    }
    for (;;) {
      if (c.peek() === "<") { const end = closes(c.src, c.i); if (end === undefined) fail(); c.i = end!; continue; }
      if (c.startsWith("[]")) { c.i += 2; continue; }
      return;
    }
  };
  atom();
  for (;;) { const save = c.i; c.ws(false); if ((c.peek() === "|" && c.peek(1) !== "|") || (c.peek() === "&" && c.peek(1) !== "&")) { c.i++; atom(); continue; } c.i = save; break; }
  return c.src.slice(start, c.i).trim();
}
/** `**`, right to left; JavaScript refuses a unary operator written before its left side without parentheses (`-a ** b`),
 *  and so does .rx. */
function parseExp(c: Cursor): Expr {
  c.ws(); const at = c.i;
  const l = parseUnary(c); c.ws(false);
  if (!c.startsWith("**") || c.startsWith("**=")) return l;
  const prefixed = /^[!\-+~]/.test(c.src.slice(at, at + 1)) || (["un", "await", "latest", "pending", "peek", "pre", "throw", "use"].includes(l.k) && !c.parened.has(l));
  if (prefixed) c.fail("a unary operator before the left side of `**` needs parentheses, as in JavaScript: `(-a) ** b` or `-(a ** b)` (07 §3)");
  c.i += 2; c.ws();
  return ex(at, { k: "bin", op: "**", l, r: parseExp(c) }, c);
}
function parseUnary(c: Cursor): Expr {
  c.ws(); const start = c.i;
  if (c.eat("!")) return ex(start, { k: "un", op: "!", e: parseUnary(c) }, c);
  if ((c.startsWith("--") || c.startsWith("++")) && c.peek(2) !== ">") { const t = c.src.slice(c.i, c.i + 2); c.fail(`\`${t}\` is the update operator, which .rx removes (07 §3) — not two signs, which are \`${t[0]}(${t[0]}x)\``); }
  for (const op of ["-", "+", "~"]) if (c.startsWith(op) && c.peek(1) !== ">") { c.i++; return ex(start, { k: "un", op, e: parseUnary(c) }, c); }
  for (const op of ["typeof", "void"]) if (c.keyword(op)) { c.ws(); return ex(start, { k: "un", op, e: parseUnary(c) }, c); }
  if (c.keyword("pre")) {
    c.ws(); const name = c.ident() ?? c.fail("pre name"); c.ws(false);
    if (c.eat("->")) { c.ws(); return ex(start, { k: "pre", name, init: parseUnary(c) }, c); }
    return ex(start, { k: "pre", name }, c);
  }
  if (c.form("peek")) { c.ws(); return ex(start, { k: "peek", e: parseUnary(c) }, c); }
  if (c.form("await")) {
    const stream = c.eat("*"); c.ws(); const e = parseUnary(c); c.ws(false);   // `await*`: the latest answer of a stream (ST-6b)
    if (c.eat("->")) { c.ws(); return ex(start, { k: "await", e, init: parseUnary(c), stream }, c); }
    return ex(start, { k: "await", e, stream }, c);
  }
  if (c.form("latest")) { c.ws(); return ex(start, { k: "latest", e: parseUnary(c) }, c); }
  if (c.form("throw")) { c.ws(); return ex(start, { k: "throw", e: parseUnary(c) }, c); }   // R-f-3: a throw expression (TC39's shape)
  if (c.keyword("use")) { c.ws(); return ex(start, { k: "use", name: c.ident() ?? c.fail("context name") }, c); }
  if (c.startsWith("pending?")) { c.i += 8; c.ws(); return ex(start, { k: "pending", e: parseUnary(c) }, c); }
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
const TY_RESERVED = new Set(["extends", "keyof", "typeof", "infer", "readonly", "unique", "new", "abstract", "import", "is", "asserts", "in", "as", "this"]);
/** 07 §3b: a regular expression literal, its pattern and flags as written: a new object each time it is evaluated. */
export type RegexLit = { regex: string; flags: string };
export const isRegexLit = (v: unknown): v is RegexLit => typeof v === "object" && v !== null && typeof (v as RegexLit).regex === "string" && typeof (v as RegexLit).flags === "string" && Object.keys(v).length === 2;
/** A literal's value as JavaScript text (07 §3b): a BigInt with its `n`, a regular expression between slashes, a number
 *  past the largest as `(1 / 0)` (not the global's name, which a module may bind). */
export function litJs(v: unknown): string {
  if (typeof v === "bigint") return `${v}n`;
  if (isRegexLit(v)) return `/${v.regex}/${v.flags}`;
  if (typeof v === "number" && !Number.isFinite(v)) return "(1 / 0)";
  return v === undefined ? "undefined" : JSON.stringify(v);
}
/** 07 §3b: the number literal at the start of `s`, as an ES module reads it — decimal (`1_000`, `.5`, `5.`, `2.e1`,
 *  `1e-3`), `0x`/`0o`/`0b` with separators, and a BigInt (`1n`, `0xffn`) — with its length; or what JavaScript refuses
 *  in a module, with the offset to refuse it at: a legacy octal (`005`, `09`), a separator not between two digits
 *  (`1__0`, `0_1`, `1_`), an exponent or a base prefix without digits, and a name or a digit right after the literal
 *  (`10._1`, `3in`, `0b12`). `compiler/src/parse.rs` `read_number`. */
export function readNumber(s: string): { len: number; v: number | bigint } | { at: number; msg: string } {
  const at = (i: number) => s[i] ?? "";
  const digit = (ch: string, radix: number) => ch !== "" && /^[0-9a-zA-Z]$/.test(ch) && parseInt(ch, 36) < radix;
  type Err = { at: number; msg: string };
  const digits = (i: number, radix: number): [number, number] | Err => {
    let n = 0;
    for (;;) {
      const ch = at(i);
      if (digit(ch, radix)) { n++; i++; }
      else if (ch === "_") { if (n === 0 || !digit(at(i + 1), radix)) return { at: i, msg: "a numeric separator `_` stands between two digits (07 §3b)" }; i++; }
      else return [i, n];
    }
  };
  const clean = (t: string) => t.replace(/_/g, "");
  let end: number, v: number | bigint;
  if (at(0) === "0" && /^[xob]$/i.test(at(1))) {
    const radix = { x: 16, o: 8, b: 2 }[at(1).toLowerCase() as "x" | "o" | "b"];
    const d = digits(2, radix); if (!Array.isArray(d)) return d;
    if (d[1] === 0) return { at: 2, msg: `\`${s.slice(0, 2)}\` is followed by its digits (07 §3b)` };
    const text = `0${at(1).toLowerCase()}${clean(s.slice(2, d[0]))}`;
    if (at(d[0]) === "n") { end = d[0] + 1; v = BigInt(text); } else { end = d[0]; v = Number(text); }
  } else {
    if (at(0) === "0" && (/^[0-9]$/.test(at(1)) || at(1) === "_"))
      return { at: 0, msg: at(1) === "_" ? "a numeric separator `_` does not follow a leading 0 (07 §3b)" : "a number does not begin with 0 (JavaScript's legacy octal, refused in a module): write it in decimal, or `0o` before octal digits (07 §3b)" };
    const d = digits(0, 10); if (!Array.isArray(d)) return d;
    let [e, int] = d; let whole = int > 0;
    if (at(e) === ".") {
      const f = digits(e + 1, 10); if (!Array.isArray(f)) return f;
      if (int === 0 && f[1] === 0) return { at: 0, msg: "a number has a digit before or after its `.` (07 §3b)" };
      e = f[0]; whole = false;
    }
    if (at(e) === "e" || at(e) === "E") {
      const sign = at(e + 1) === "+" || at(e + 1) === "-" ? 1 : 0;
      const x = digits(e + 1 + sign, 10); if (!Array.isArray(x)) return x;
      if (x[1] === 0) return { at: e, msg: "an exponent has digits: `1e3`, `1e-3` (07 §3b)" };
      e = x[0]; whole = false;
    }
    if (whole && at(e) === "n") { end = e + 1; v = BigInt(clean(s.slice(0, e))); } else { end = e; v = Number(clean(s.slice(0, e))); }
  }
  const next = String.fromCodePoint(s.codePointAt(end) ?? 0);
  if (/^[\p{Alphabetic}\p{N}_$\\]$/u.test(next)) return { at: end, msg: `\`${next}\` directly after a number: JavaScript refuses a name or a digit there — a space or a parenthesis between them (07 §3b)` };
  return { len: end, v };
}
/** 07 §3b: the regular expression literal at the cursor (a `/`), as JavaScript reads one — up to the `/` that is not
 *  escaped and not in a class, on one line, then its flags — and checked as JavaScript checks it before it runs. */
function readRegex(c: Cursor): RegexLit {
  const at = c.i; c.i++; const start = c.i; let cls = false;
  for (;;) {
    const ch = c.peek();
    if (c.eof() || jsLineEnd(ch)) { c.i = at; c.fail("a regular expression ends with `/` on its line (07 §3b)"); }
    if (ch === "\\") { c.i++; if (c.eof() || jsLineEnd(c.peek())) continue; }
    else if (ch === "[") cls = true;
    else if (ch === "]") cls = false;
    else if (ch === "/" && !cls) break;
    c.i++;
  }
  const regex = c.src.slice(start, c.i); c.i++;
  const fstart = c.i; while (/^[A-Za-z0-9_$]$/.test(c.peek())) c.i++;
  const flags = c.src.slice(fstart, c.i);
  try { new RegExp(regex, flags); } catch { c.i = at; c.fail("JavaScript refuses this regular expression: its pattern or its flags (07 §3b)"); }
  return { regex, flags };
}
/** 07 §3a: the escape at the cursor (a ``) of a quoted string or a template, cooked as JavaScript's strict mode (an ES
 *  module) cooks it; the cursor is left past it. What JavaScript refuses is refused, at the backslash: a legacy octal
 *  escape (`\01`, `\7`), `\8` and `\9`, an `\x` or `\u` without its hex digits, a code point past U+10FFFF — and a lone
 *  surrogate (`"\uD800"`), which no string of the compiler holds (a pair is one code point). */
function cookEscape(c: Cursor): string {
  const at = c.i; c.i++;
  const bad = (msg: string): never => { c.i = at; return c.fail(`${msg} (07 §3a)`); };
  const hex = (n: number): number | null => { const t = c.src.slice(c.i, c.i + n); if (t.length !== n || !/^[0-9a-fA-F]*$/.test(t)) return null; c.i += n; return [...t].reduce((v, d) => Math.min(v * 16 + parseInt(d, 16), 0xFFFFFFFF), 0); };
  if (c.eof()) return bad("an escape: a character after the backslash");
  const cp = c.src.codePointAt(c.i)!, ch = String.fromCodePoint(cp); c.i += ch.length;
  const simple: Record<string, string> = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", v: "\v" };
  if (ch in simple) return simple[ch];
  if (ch === "0" && !/[0-9]/.test(c.peek())) return "\0";
  if (/[0-9]/.test(ch)) return bad("an escape: `\\0` is the only digit escape — a character by its code is `\\xHH` or `\\u{…}`");
  if (ch === "\r") { c.eat("\n"); return ""; }
  if (ch === "\n" || ch === "\u2028" || ch === "\u2029") return "";
  if (ch === "x") { const v = hex(2); return v === null ? bad("an escape: `\\x` takes two hex digits") : String.fromCharCode(v); }
  if (ch === "u") {
    const unit = (): number | null => {
      if (c.eat("{")) { const n = /^[0-9a-fA-F]*/.exec(c.src.slice(c.i))![0].length; const v = n > 0 ? hex(n) : null; return v !== null && c.eat("}") && v <= 0x10FFFF ? v : null; }
      return hex(4);
    };
    let v = unit(); if (v === null) return bad("an escape: `\\u` takes four hex digits, or a code point up to 10FFFF in braces");
    if (v >= 0xD800 && v < 0xDC00) { const save = c.i; const lo = c.eat("\\u") ? hex(4) : null; if (lo !== null && lo >= 0xDC00 && lo < 0xE000) v = 0x10000 + ((v - 0xD800) << 10) + (lo - 0xDC00); else c.i = save; }
    if (v >= 0xD800 && v < 0xE000) return bad("an escape: a lone surrogate is no character — write the pair, or the code point in braces (`\\u{1F30D}`)");
    return String.fromCodePoint(v);
  }
  return ch;
}
/** R4 (RFC 11): the index just past the string or template literal opening at `s[j]`, with the spans of a template's own
 *  substitutions in `subs`. A substitution is scanned as code: braces nest, and a string or template inside it is skipped
 *  whole, so `${"}"}` does not end it. Null when the literal is not closed (`oneLine`: on its line). */
export function quotedEnd(s: string, j: number, subs: [number, number][], oneLine = false): number | null {
  const open: [string, number][] = [[s[j++], 0]]; let start = 0;   // the literals that are open, each with the braces open in its substitution (0: in the literal's own text)
  while (j < s.length) {
    const top = open[open.length - 1], c = s[j++];
    if (oneLine && c === "\n") return null;
    if (top[1] === 0) {
      if (c === "\\") { if (!oneLine || s[j] !== "\n") j++; }
      else if (c === top[0]) { open.pop(); if (!open.length) return j; }
      else if (c === "$" && top[0] === "`" && s[j] === "{") { j++; top[1] = 1; if (open.length === 1) start = j; }
    } else if (c === "{") top[1]++;
    else if (c === "}") { if (--top[1] === 0 && open.length === 1) subs.push([start, j - 1]); }
    else if (c === '"' || c === "'" || c === "`") open.push([c, 0]);
  }
  return null;
}
function tyTokens(s: string): { t: TyTok[]; nl: boolean[] } | null {   // the tokens, and whether a line break comes before each (a member of an object type may end at one)
  const out: TyTok[] = [], nl: boolean[] = []; let j = 0, brk = false;
  const wordCh = (c: string) => /[\w$]/.test(c) || c.charCodeAt(0) >= 0x80;
  while (j < s.length) {
    const ch = s[j];
    if (/\s/.test(ch)) { brk ||= ch === "\n"; j++; continue; }
    if (s.startsWith("//", j) || s.startsWith("/*", j)) { const e = tokenEnd(s, j); brk ||= s.slice(j, e).includes("\n"); j = e; continue; }
    nl.push(brk); brk = false;
    if (ch === '"' || ch === "'" || ch === "`") {
      const subs: [number, number][] = []; const e = quotedEnd(s, j, subs); if (e === null) return null; j = e;
      if (subs.some(([a, z]) => !oneType(s.slice(a, z)))) return null;   // a template literal type's substitution is a type: `${c+1}` makes the whole a comparison
      out.push({ lit: "str" }); continue;
    }
    if (/[0-9]/.test(ch)) { while (j < s.length && /[A-Za-z0-9._]/.test(s[j])) j++; out.push({ lit: "num" }); continue; }
    if (wordCh(ch)) { const k = j; while (j < s.length && wordCh(s[j])) j++; out.push({ w: s.slice(k, j) }); continue; }
    const p = TY_PUNCT.find(p => s.startsWith(p, j)); if (!p) return null;   // `+`, `-?`, `+?` only as a mapped type's modifiers; elsewhere the grammar refuses them
    out.push({ p }); j += p.length;
  }
  return { t: out, nl };
}
export function looksLikeTypes(text: string): boolean { return tyGrammar(text, false); }
function oneType(text: string): boolean { return tyGrammar(text, true); }   // one type, consumed whole (a template literal type's substitution)
function tyGrammar(text: string, one: boolean): boolean {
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
    i++; if (!params(")")) return false; if (!eat("=>")) return false; return ret();
  };
  const ret = (): boolean => {   // a type, or a predicate `x is T` / `asserts x [is T]`
    const save = i;
    if (eatWord("asserts") && name()) { if (eatWord("is")) return ty(); return true; }
    i = save; if (name() && eatWord("is")) return ty();
    i = save; return ty();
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
    if (eatWord("keyof") || eatWord("unique") || eatWord("readonly")) return operator();
    if (eatWord("infer")) {
      if (!name()) return false;
      const save = i; if (eatWord("extends")) { if (!(operator() && !at("?"))) i = save; }   // `infer U extends T`, unless it begins a conditional type's `extends`
      return true;
    }
    return postfix();
  };
  const postfix = (): boolean => {
    if (!primary()) return false;
    while (at("[")) { i++; if (eat("]")) continue; if (!(ty() && eat("]"))) return false; }
    return true;
  };
  const args = (): boolean => {   // after a name: `<T, U>`
    if (!eat("<")) return true;
    for (;;) { if (!ty()) return false; if (eat(">")) return true; if (!eat(",")) return false; }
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
    if (x.w === "typeof") { i++; if (!eatWord("import") && !name()) return false; return dotted() && args(); }
    if (x.w === "import") { i++; if (!(eat("(") && isLit(i, "str"))) return false; i++; if (!eat(")")) return false; return dotted() && args(); }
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
        else { i = s2; if (!name()) return false; if (!dotted()) return false; if (!eat("]")) return false; } }
    } else if (!propName()) return false;
    void (eat("?") || eat("-?") || eat("+?"));
    if (at("(") || at("<")) { if (eat("<") && !typeParams()) return false; return eat("(") && params(")") && (!eat(":") || ret()); }   // a method
    if (eat(":")) return ty();
    return false;   // a member with no type is `any` in a declaration but not in an object type literal
  };
  return (one ? ty() : list()) && i === t.length;
}
/** 07 §3: whether `text` holds a name that is no value's: then `f<text>(…)` is no comparison of values, and is a call. A
 *  list whose every name is bound in the module (`a<b>(c)`, `f(a<b, c>(d))`), or that has none (`a<1>(c)`), is compared.
 *  Field and parameter names are not mentions, nor is a string literal (masked, `___`). */
function namesType(text: string, values: Set<string>): boolean {
  const t = maskedStrings(text), own = new Set([...t.matchAll(/\(([\w$\s,]*)\)\s*=>/g)].flatMap(m => m[1].split(",").map(x => x.trim())));
  for (const m of t.matchAll(/(\.\s*)?(?<![\w$])([A-Za-z_$][\w$]*)(?=(\s*\??\s*:)?)/g)) if (!m[1] && m[3] === undefined && !/^(\$\d+|_+)$/.test(m[2]) && !own.has(m[2]) && !values.has(m[2])) return true;
  return false;
}
function typeArgsAt(s: string, i: number): { text: string; end: number } | null {
  if (s[i] !== "<") return null; let depth = 0;
  for (let j = i; j < s.length; j++) {
    const ch = s[j];
    if (ch === '"' || ch === "'" || ch === "`") { const e = quotedEnd(s, j, []); if (e === null) return null; j = e - 1; continue; }   // R4: a string type argument is skipped whole (`f<"}">(x)`)
    if (s.startsWith("//", j) || s.startsWith("/*", j)) { j = tokenEnd(s, j) - 1; continue; }
    if ("<([{".includes(ch)) depth++;
    else if (")]}".includes(ch) || (ch === ">" && s[j - 1] !== "=")) {
      if (--depth === 0) { const text = s.slice(i + 1, j).trim(); return ch === ">" && s[j + 1] === "(" && looksLikeTypes(text) ? { text, end: j + 1 } : null; }
    }
  }
  return null;
}
/** 07 §3: a member chain may go on on the next line, a line that begins with `.name` or `?.` (a formatter's way to break
 *  a long chain): the cursor is moved there. Elsewhere, and where the next line begins otherwise, it stays. */
function chainContinues(c: Cursor) {
  const save = c.i; c.ws();
  const on = c.src.slice(save, c.i).includes("\n") && ((c.peek() === "." && /^[A-Za-z_$]/.test(c.peek(1))) || (c.startsWith("?.") && !/[0-9]/.test(c.peek(2))));
  if (!on) c.i = save;
}
/** 07 §3 (2026-12-02, the seventh review's b02): a choice may go on on the next line, a line that begins with `?` (not
 *  `?.`, `??`): Prettier's layout of a long one (`cond\n  ? a\n  : b`). No line of .rx could begin so before. */
function ternaryContinues(c: Cursor) {
  const save = c.i; c.ws();
  const on = c.src.slice(save, c.i).includes("\n") && c.peek() === "?" && c.peek(1) !== "." && c.peek(1) !== "?";
  if (!on) c.i = save;
}
/** 07 §3 (2026-11-30, the fourth review's N4-7): `pick` and a template right after it, on its line, were read as two
 *  statements — the template's string then had `.tags.push(…)` applied, and the program threw. A template right after an
 *  expression on its line is JavaScript's tagged template: refused where it is written. The crate's `TAGGED`. */
const TAGGED = 'a tagged template, `f`…``, is a call of `f` with the template\'s pieces, which .rx does not write: call the function with the value it needs, `f(x)`, or give it the text a template makes, `f(`…${x}…`)` (07 §3)';
function parsePostfix(c: Cursor): Expr {
  let e = parsePrimary(c); let targs: string | undefined; const start = spanOf(e)?.[0] ?? c.i;
  for (;;) {
    chainContinues(c);
    if (c.peek() === "<" && (e.k === "id" || e.k === "member")) { const t = typeArgsAt(c.src, c.i); if (!t || (c.known && !namesType(t.text, c.known))) return e; c.typeArgs = true; c.i = t.end; targs = t.text; continue; }
    if (c.eat("?.")) { if (c.peek() === "[") { c.i++; c.ws(); const i = parseExpr(c); c.ws(); c.expect("]"); e = ex(start, { k: "index", o: e, i, opt: true }, c); } else e = ex(start, { k: "member", o: e, p: c.ident() ?? c.fail("member"), opt: true }, c); }
    else if (c.eat(".")) e = ex(start, { k: "member", o: e, p: c.ident() ?? c.fail("member") }, c);
    else if (c.peek() === "[") { c.i++; c.ws(); const i = parseExpr(c); c.ws(); c.expect("]"); e = ex(start, { k: "index", o: e, i }, c); }
    else if (c.peek() === "(") {
      c.i++; c.ws(); const args: Expr[] = [];
      while (!c.startsWith(")")) { args.push(parseArg(c)); c.ws(); if (!c.eat(",")) break; c.ws(); }
      c.expect(")"); e = ex(start, { k: "call", f: e, args, ...(targs ? { targs } : {}) }, c); targs = undefined;
    } else if (/^[ \t]*`/.test(c.src.slice(c.i))) { c.ws(false); c.fail(TAGGED); }   // the fourth review's N4-7: read as two statements, it was mis-compiled
    else return e;
  }
}
function parsePrimary(c: Cursor): Expr {
  c.ws(); const start = c.i;
  if (/^<style\b/.test(c.src.slice(c.i))) {                           // 07 CSS-5: a stylesheet as a value — its class map
    const line = c.line; c.i += "<style".length; c.ws(); if (!c.eat(">")) c.fail("CSS-5: a class map is `<style>…</style>`, with no attributes");
    const end = c.src.indexOf("</style>", c.i); if (end < 0) c.fail("expected </style>");
    const css = c.src.slice(c.i, end); c.i = end + "</style>".length; return ex(start, { k: "stylemap", css, line }, c);
  }
  if (/^server\s+fn\s*\(/.test(c.src.slice(c.i))) {                   // 12 SF-1d: an anonymous server fn, for whatever wraps it
    c.keyword("server"); c.ws(); c.keyword("fn"); c.ws(); c.expect("("); c.ws();
    const params: string[] = []; const ptypes: (string | undefined)[] = [];
    while (!c.startsWith(")")) { params.push(c.bound("param")); ptypes.push(optType(c)); c.ws(); if (!c.eat(",")) break; c.ws(); }
    c.expect(")"); const ret = optType(c, true); c.ws();
    return ex(start, { k: "serverfn", params, ptypes, ret, body: parseBlock(c) }, c);
  }
  const ch = c.peek();
  if (ch === "`") {                                                   // template literal
    c.i++; const parts: (string | Expr)[] = []; let s = "";
    while (!c.eof() && c.peek() !== "`") {
      if (c.startsWith("${")) { c.i += 2; if (s) parts.push(s); s = ""; c.ws(); parts.push(parseExpr(c)); c.ws(); c.expect("}"); continue; }
      if (c.peek() === "\\") { s += cookEscape(c); continue; }
      if (c.peek() === "\r") { c.i++; c.eat("\n"); s += "\n"; continue; }   // 07 §3a: a template's line end is a line feed, as JavaScript cooks it
      s += c.peek(); c.i++;
    }
    c.expect("`"); if (s || !parts.length) parts.push(s); return ex(start, { k: "tpl", parts }, c);
  }
  if (ch === '"' || ch === "'") {
    c.i++; let s = "";
    while (!c.eof() && c.peek() !== ch) {
      if (c.peek() === "\\") { s += cookEscape(c); continue; }
      if (c.peek() === "\n" || c.peek() === "\r") c.fail("a quoted string ends on its line: a line break in it is `\\n`, or the string is a template (07 §3a)");
      s += c.peek(); c.i++;
    }
    c.expect(ch); return ex(start, { k: "lit", v: s }, c);
  }
  if (/^[0-9]$/.test(ch) || (ch === "." && /^[0-9]$/.test(c.peek(1)))) {   // 07 §3b
    const n = readNumber(c.src.slice(c.i));
    if ("at" in n) { c.i += n.at; c.fail(n.msg); }
    c.i += n.len; return ex(start, { k: "lit", v: n.v }, c);
  }
  if (ch === "/") { const v = readRegex(c); return ex(start, { k: "lit", v }, c); }                  // 07 §3b
  if (c.eat("(")) { c.ws(); const e = parseSeq(c); c.ws(); c.expect(")"); c.parened.add(e); return e; }
  if (c.keyword("new")) {                                             // 10 SV-7a (2026-11-29): `new Date(…)`, a built-in that says it is made so
    c.ws(); const ns = c.i; const name = c.ident() ?? c.fail("`new Name(…)`: a built-in that is made, `new Date(…)` (10 SV-7a)");
    const f = ex(ns, { k: "id", name }, c); c.ws(false);
    // (2026-11-30, the third review's R3-8: the line this gave for a Set, `source seen: Set<…> := new Set()`, did not
    // compile — `new` makes a Date alone, 10 SV-7a)
    if (c.startsWith("<")) c.fail(name === "Date"
      ? `\`new ${name}<…>\`: a type argument is not written at \`new\` — the value's type is said where it is declared, \`source at: ${name} := new ${name}(…)\` (07 §2, 10 SV-7a)`
      : `\`new ${name}<…>\`: a type argument is not written at \`new\` — the value's type is said where it is held, \`x: ${name}<…> = new ${name}(…)\` (an equation) or \`source x: ${name}<…> := …\` (07 §2, 10 SV-7a)`);   // (R9-4, 2026-12-04: what this said of a `.js` module's factory was stale since SV-7a's class rows)
    if (c.startsWith(".")) c.fail(`\`new ${name}.…\`: \`new\` makes a built-in .rx binds by its own name (\`new Date(…)\`, 10 SV-7a); a member of a namespace (\`Intl.NumberFormat\`) is made in a JavaScript module the program imports, or the value's own method does it (\`n.toLocaleString(…)\`)`);
    if (!c.startsWith("(")) c.fail(`\`new ${name}\` is written with its arguments, \`new ${name}(…)\` (10 SV-7a)`);
    c.i++; c.ws(); const args: Expr[] = [];
    while (!c.startsWith(")")) { args.push(parseArg(c)); c.ws(); if (!c.eat(",")) break; c.ws(); }
    c.expect(")"); return ex(start, { k: "call", f, args, make: true }, c);
  }
  if (c.eat("[")) {
    c.ws(); const items: Expr[] = [];
    while (!c.startsWith("]")) { const s0 = c.i; if (c.eat("...")) { c.ws(); items.push(ex(s0, { k: "spread", e: parseExpr(c) }, c)); } else items.push(parseExpr(c)); c.ws(); if (!c.eat(",")) break; c.ws(); }
    c.expect("]"); return ex(start, { k: "arr", items }, c);
  }
  if (c.eat("{")) {
    c.ws(); const fields: ({ key: string; v: Expr } | { spread: Expr })[] = [];
    while (!c.startsWith("}")) {
      if (c.eat("...")) { c.ws(); fields.push({ spread: parseExpr(c) }); c.ws(); if (!c.eat(",")) break; c.ws(); continue; }
      const k0 = c.i; const key = c.ident() ?? (c.peek() === '"' || c.peek() === "'" ? String((parsePrimary(c) as { v: unknown }).v) : c.fail("field")); c.ws();
      if (c.eat(":")) { c.ws(); fields.push({ key, v: parseExpr(c) }); } else fields.push({ key, v: ex(k0, { k: "id", name: key }, { i: k0 + key.length }) });
      c.ws(); if (!c.eat(",")) break; c.ws();
    }
    c.expect("}"); return ex(start, { k: "rec", fields }, c);
  }
  if (c.keyword("true")) return ex(start, { k: "lit", v: true }, c);
  if (c.keyword("false")) return ex(start, { k: "lit", v: false }, c);
  if (c.keyword("undefined")) return ex(start, { k: "lit", v: undefined }, c);
  if (c.keyword("null")) return ex(start, { k: "lit", v: null }, c);
  if ((c.i === 0 || c.src[c.i - 1] === "\n") && looksLikeDecl(c)) {   // 07 §3: a line break ends a declaration, so the expression it needs is not there — the next line is a declaration of its own (`export error E(id) =>` at the end of its line); said where it is missing, as the crate's parses say it (ref/mutants F3)
    c.i = c.src.slice(0, c.i).trimEnd().length; c.fail("expression (a line break ends a declaration, 07 §3: the next line is a declaration of its own)");
  }
  const id = c.ident();
  if (id) return ex(start, { k: "id", name: id }, c);
  c.fail("expression");
}

// ---- markup ----
// Markup continues until `closeTag` is seen (or end of input for top level).
function parseMarkup(c: Cursor, closeTag: string | null): Markup[] {
  const out: Markup[] = [];
  const inElement = closeTag !== null && closeTag !== "}";
  let text0 = 0;
  for (;;) {
    if (inElement) {                                                 // 07 §4: the text up to the next node, as Solid's JSX reads it (jsxText)
      const s0 = c.i; text0 = s0; while (!c.eof() && !"<{}".includes(c.peek())) c.i++;
      const t = jsxText(c.src.slice(s0, c.i)); if (t) out.push(ex(s0, { k: "text", s: t }, c));
    } else c.ws();
    if (c.eof()) { if (closeTag !== null) c.fail(`expected </${closeTag}>`); return out; }
    if (closeTag !== null && closeTag !== "}" && c.startsWith(`</${closeTag}>`)) { c.i += closeTag.length + 3; return out; }   // `""` is a fragment's close tag
    if (closeTag === "}" && c.startsWith("}")) { c.i++; return out; }
    const line = c.line, m0 = c.i;                                   // for diagnostics: the line a reader or an application is on
    if (c.startsWith("<")) { out.push(ex(m0, { ...parseElement(c), line }, c)); continue; }
    if (c.startsWith("{")) {
      try {
        c.i++; c.ws();
        const ctl = parseControl(c);                                 // `{if …}` / `{for …}` / `{loading …}` inside an element
        if (ctl) { c.ws(); c.expect("}"); out.push(ex(m0, { ...ctl, line }, c)); continue; }
        const e = parseExpr(c); c.ws(); c.expect("}"); out.push(ex(m0, { k: "read", e, line }, c)); continue;
      } catch (err) { if (inElement && err instanceof ParseError) bracelessControl(c, text0, m0, err); throw err; }
    }
    if (!inElement) { const ctl = parseControl(c); if (ctl) { out.push(ex(m0, { ...ctl, line }, c)); continue; } }
    if (closeTag === null && looksLikeDecl(c)) c.fail("declaration after markup: a block is declarations, then its view");
    // text up to < { } or newline; a line's trailing whitespace is not text (JSX)
    let s = "";
    while (!c.eof() && !"<{}\n".includes(c.peek())) { s += c.peek(); c.i++; }
    if (c.peek() === "\n" || c.eof()) s = s.replace(/[ \t\r]+$/, "");
    if (!inElement) {
      // outside an element, bare text is not markup: a block is declarations, then markup
      if (s.trim() === "") { if (c.peek() === "}") c.fail("expected a declaration or markup");   /* a `}` that closes nothing (it was read again and again, with no end) */ if (c.peek() === "\n") c.i++; continue; }
      if (s.includes(":=")) c.fail("W-2: write in reactive scope (no statement position)");
      c.fail("expected a declaration or markup");
    }
    c.fail("expected a declaration or markup");                      // in an element, a stray `}`: the text before it was read above
  }
}
/** 07 §4: a run of JSX text as Solid's compiler reads it (its `trim_jsx_text`, Babel's `trimWhitespace`): `\r` dropped;
 *  where the run holds a line break, each line after the first loses its leading white space, the lines that are only
 *  white space go, and the rest are joined by a space; then every run of white space is one space. So `<span> · note`
 *  keeps its space, and the indentation between elements is nothing. */
export function jsxText(raw: string): string {
  let t = raw.replace(/\r/g, "");
  if (t.includes("\n")) t = t.split("\n").map((l, i) => i ? l.replace(/^\s+/, "") : l).filter(l => !/^\s*$/.test(l)).join(" ");
  return t.replace(/\s+/g, " ");
}
/** 07 §4: a control form written inside an element without the braces it needs there (`<main> errored fallback(e) { … }
 *  { … } </main>`): its words are read as the element's text, and the block after them as an expression child, which
 *  fails inside the block (`expected '}' near 'class="error">…'`). Where the child does not parse and the text before it
 *  ends with a control form's word that, read from there, is a whole control form, the failure says so, at the word;
 *  anything else keeps the expression's failure (the caller throws it). Only a failure is changed. The crate's
 *  `braceless_control` alike. */
function bracelessControl(c: Cursor, text0: number, brace: number, _err: ParseError): void {
  const raw = c.src.slice(Math.min(text0, brace), brace);
  const line = raw.slice(raw.lastIndexOf("\n") + 1);
  const lead = line.length - line.trimStart().length;
  const kw = /^[A-Za-z]*/.exec(line.slice(lead))![0];
  if (!["if", "for", "loading", "errored"].includes(kw)) return;
  const at = brace - line.length + lead, was = c.i;
  c.i = at;
  let ok = false; try { ok = parseControl(c) !== null; } catch { ok = false; }
  if (!ok) { c.i = was; return; }   // a recovering parse goes on from where the failure left it
  c.i = at;
  c.fail(`\`${kw} …\` inside an element is a child, written in braces: \`{${kw} … { … }}\` — without them its words are the element's text and the block after them an expression (07 §4)`);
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
      if (c.eat("(")) { c.ws(); errName = c.bound("error name"); c.ws(false); if (c.eat(":")) classes = parseClasses(c); c.ws(); c.expect(")"); }   // `fallback(e)` / `fallback(e: A | B)` (R-f-4)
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
      while (ok) { c.ws(); if (c.eat(")")) break; const n = c.ident(); if (!n || KEYWORDS.has(n)) { ok = false; break; } params.push(c.binds(n)); c.ws();
        if (c.startsWith(":")) c.fail(`view (${n}: …): a render prop's parameters are names alone — what each holds is what the component's prop declares (\`children: (${n}: Row) => View\`), and TypeScript reads it there: write \`view (${n}) { … }\` (09 MO-11k)`);   // (2026-12-01, the sixth review's N6-10: `view (r: Row)` was a bare "expected '}'")
        if (!c.eat(",") && !c.startsWith(")")) ok = false; }
      if (ok) { c.ws(); if (c.eat("{")) { const { decls, body } = parseBlockBody(c); return { k: "mview", ...(prop ? { prop } : {}), params, decls, body }; } }
    }
    c.i = save;
  }
  if (c.keyword("for")) {
      c.ws(); const paren = c.eat("("); if (paren) c.ws();                 // RG-2b (2026-11-29): `for (x, i) in xs`, the row's index too
      const name = c.bound("for name"); c.ws();
      let index: string | undefined;
      if (paren) { c.expect(","); c.ws(); index = c.bound("for index"); c.ws(); c.expect(")"); c.ws(); }
      if (!c.keyword("in")) c.fail("in"); c.ws(); const xs = parseExpr(c); c.ws(); c.expect("{");
      const { decls, body } = parseBlockBody(c);
      return { k: "mfor", name, ...(index !== undefined ? { index } : {}), xs, decls, body };
  }
  return null;
}
/** A reactive block body: declarations, then markup, up to the closing `}` (03: any block is decls then view). */
function parseBlockBody(c: Cursor): { decls: Decl[]; body: Markup[] } {
  const decls: Decl[] = [];
  for (;;) {
    c.ws();
    if (!looksLikeDecl(c)) break;
    if (c.startsWith("import ")) c.fail(IMPORT_IN_BLOCK);
    const at = c.i; decls.push(...parseDecls1(c)); c.ws(); c.eat(";"); c.progress(at, "declaration");
  }
  return { decls, body: parseMarkup(c, "}") };
}
/** MO-1: an import is the module's — in a block it was read as a declaration no loader resolves (ref/mutants F6). The same words in the crate's parse.rs. */
const IMPORT_IN_BLOCK = "an import is the module's: it is written at the top level, with the module's other imports, and not in a block (09 MO-1) — move it above";
function looksLikeDecl(c: Cursor) {
  const save = c.i; c.ws();
  const r = destructuringAhead(c) || c.startsWith("source ") || c.startsWith("effect") || c.startsWith("fn ") || c.startsWith("component ") || c.startsWith("deferred ") || c.startsWith("action ") || c.startsWith("provide ") || c.startsWith("context ") || c.startsWith("import ") || c.startsWith("export ") || c.startsWith("type ") || c.startsWith("interface ") || /^error\s+[A-Z]/.test(c.src.slice(c.i)) || /^server\s+(fn|action)\b/.test(c.src.slice(c.i)) ||
    (() => { const id = c.ident(); c.ws(false); if (!id || KEYWORDS.has(id)) return false; if (c.peek() === ":" && c.peek(1) !== "=") return true; const ok = (c.peek() === "=" && c.peek(1) !== "=") || /^key\s+[A-Za-z_$][\w$]*\s*=[^=>]/.test(c.src.slice(c.i)); return ok; })();
  c.i = save; return r;
}
/** A component declared with a small letter (the same words in the crate's parse.rs). */
function lowerComponent(name: string): string {
  const cap = name[0].toUpperCase() + name.slice(1);
  return `component name: a component's name begins with a capital, \`component ${cap}(…)\` — a tag that begins with a small letter is an element (RG-4a), so \`<${name}>\` would not apply it`;
}
/** An attribute's name that ends at its `:`, and what to write instead (the same words in the crate's parse.rs). */
function attrNamespace(name: string, thenEq: boolean): string {
  const bare = name.replace(/:+$/, "");
  return thenEq && name.endsWith(":") ? `attr: an attribute is given its value with \`=\`, not \`:=\` — \`${bare}=…\` (\`${name}\` names no attribute: a namespaced one is \`on:click\`, \`prop:value\`)`
    : `attr: \`${name}\` names no attribute — a namespaced one has a name after its \`:\`, \`on:click\`, \`prop:value\``;
}
function parseElement(c: Cursor): Markup {
  c.expect("<");
  if (c.eat(">")) return { k: "el", tag: "", attrs: [], children: parseMarkup(c, "") };   // fragment `<>…</>`
  const tag = c.tagName() ?? c.fail("tag");
  if (tag === "style") {                                               // 07 §6b CSS-1: a stylesheet is raw text — no `{…}` holes exist
    c.ws(); if (!c.eat(">")) c.fail(c.src.slice(c.i).startsWith("ref") ? "CSS-5: a class map is a declaration, `styles = <style>…</style>` — TSRX's `<style ref={styles}>` assigns into a variable, and a name here is bound once, by its declaration" : "CSS-1: a <style> takes no attributes: `<style>…</style>`");
    const end = c.src.indexOf("</style>", c.i); if (end < 0) c.fail("expected </style>");
    const css = c.src.slice(c.i, end); c.i = end + "</style>".length;
    return { k: "style", css };
  }
  const attrs: { name: string; e: Expr }[] = [];
  for (;;) {
    c.ws();
    if (c.eat("/>")) return { k: "el", tag, attrs, children: [] };
    if (c.eat(">")) break;
    if (c.startsWith("{")) {                                            // 07 §4: a spread attribute, `{...e}`: every field of e, in order with the named ones
      c.eat("{"); c.ws(); const d0 = c.i; if (!c.eat("...")) c.fail("attr: an attribute in braces is a spread, `{...props}`"); const span: [number, number] = [d0, c.i]; c.ws();
      attrs.push(at({ name: "...", e: parseExpr(c) }, span)); c.ws(); c.expect("}"); continue;
    }
    const a0 = c.i; const name = c.tagName() ?? c.fail("attr");
    if (name.endsWith(":") || name.includes("::")) { const eq = c.peek() === "="; c.i = a0; c.fail(attrNamespace(name, eq)); }   // JSX's namespaced name has a part after its `:` (ref/mutants F1: `class:="x"` was read as an attribute `class:`)
    const span: [number, number] = [a0, c.i]; c.ws(false);   // an attribute is placed on its name
    if (!c.eat("=")) { attrs.push(at({ name, e: at({ k: "lit", v: true }, span) }, span)); continue; }   // boolean attribute
    c.ws();
    if (c.eat("{")) { c.ws(); attrs.push(at({ name, e: parseExpr(c) }, span)); c.ws(); c.expect("}"); }
    else if (c.peek() === '"' || c.peek() === "'") {                   // 07 §3a: an attribute's quoted value is JSX's, its text as written — no escape is cooked (`pattern="\d+"`)
      const s0 = c.i; const q = c.peek(); c.i++; const end = c.src.indexOf(q, c.i); if (end < 0) c.fail(`expected '${q}'`);
      attrs.push(at({ name, e: at({ k: "lit", v: c.src.slice(c.i, end) }, [s0, end + 1]) }, span)); c.i = end + 1;
    }
    else attrs.push(at({ name, e: parsePrimary(c) }, span));
  }
  const children = parseMarkup(c, tag);
  return { k: "el", tag, attrs, children };
}
