// C-3, O-4b (2026-12-19): whether a value of a declared type may hold a function, read from TypeScript's type grammar. Only
// what the grammar here proves is data: an unknown name, `any` and `unknown` are not. It replaced a scan for words that name
// data, which took a generic's default, a conditional type and `{ name: string }` (a function has a `name`) for data. The
// crate's check/shapes.rs and ts.rs.
import type { Decl, Program } from "./ast.ts";
import type { ModSig, TypeViews } from "./check.ts";
import { tyFields, tyMembers, tyStep } from "./check.ts";
import { closesAt, memberBreak, quotedEnd, splitTop, type JsDecl } from "./parse.ts";

/** A type, as far as this asks. `rec`: which field makes it one no function has decides whether a function may be given for it. */
type Field = { name: string; optional: boolean; data: boolean };
type Shape =
  | { k: "open" }                                  // may hold a function, or is not known
  | { k: "keys"; keys: [string, boolean][] }       // strings and numbers, each with whether the field it named was optional; `*`: any
  | { k: "prim" }                                  // another primitive
  | { k: "data" }                                  // data, with no more known
  | { k: "rec"; fields: Field[] };                 // a record: its fields (`*`: an index signature)
const OPEN: Shape = { k: "open" }, PRIM: Shape = { k: "prim" }, DATA: Shape = { k: "data" };
const ANY_KEY = (): Shape => ({ k: "keys", keys: [["*", false]] });
/** What every function has (`Function` and `Object`): a record with these fields alone may be one. */
const FUNCTION_MEMBERS = new Set(["apply", "call", "bind", "toString", "prototype", "length", "arguments", "caller", "name", "constructor", "toLocaleString",
  "valueOf", "hasOwnProperty", "isPrototypeOf", "propertyIsEnumerable"]);
/** The platform's objects: their methods are the host's. */
const PLATFORM = new Set(["Date", "RegExp", "URL", "URLSearchParams", "Blob", "File", "FormData", "Headers", "Node", "Document", "Element", "Window", "EventTarget",
  "AbortSignal", "ArrayBuffer", "DataView", "DOMRect", "Int8Array", "Uint8Array", "Uint8ClampedArray", "Int16Array", "Uint16Array", "Int32Array", "Uint32Array",
  "Float32Array", "Float64Array", "BigInt64Array", "BigUint64Array", "Error", "TypeError", "RangeError", "SyntaxError", "ReferenceError", "EvalError", "URIError",
  "AggregateError", "DOMException", "Event", "UIEvent", "MouseEvent", "PointerEvent", "KeyboardEvent", "TouchEvent", "WheelEvent", "InputEvent", "FocusEvent",
  "SubmitEvent", "DragEvent", "ClipboardEvent", "CompositionEvent", "CustomEvent", "AnimationEvent", "TransitionEvent", "MessageEvent", "ErrorEvent", "ProgressEvent",
  "StorageEvent", "PopStateEvent", "HashChangeEvent", "PageTransitionEvent", "PromiseRejectionEvent", "CloseEvent", "BeforeUnloadEvent", "FormDataEvent", "ToggleEvent",
  "MediaQueryListEvent", "TrackEvent", "SecurityPolicyViolationEvent", "GamepadEvent", "DeviceMotionEvent", "DeviceOrientationEvent", "FileList", "DOMRectReadOnly",
  "ImageData", "Response", "Request", "Touch", "NodeList", "HTMLCollection"]);
/** How many tokens one question reads, through every declaration it reaches: past it the type is not known. */
const FUEL = 20_000;

const when = (data: boolean): Shape => data ? DATA : OPEN;
const isKeys = (x: Shape): x is Extract<Shape, { k: "keys" }> => x.k === "keys";
const anyKey = (ks: [string, boolean][]) => ks.some(k => k[0] === "*");
/** Whether no function may be given for it (TypeScript's assignability), nor be a part of it. */
function data(s: Shape): boolean {
  if (s.k !== "rec") return s.k !== "open";
  const own = (f: Field) => !FUNCTION_MEMBERS.has(f.name);
  // all optional: TypeScript asks for one of them in common (a weak type)
  return s.fields.every(f => f.data) && (s.fields.every(f => f.optional) ? s.fields.length > 0 && s.fields.every(own) : s.fields.some(f => !f.optional && own(f)));
}
const parts = (x: Shape) => data(x) || x.k === "rec" && x.fields.every(f => f.data);
/** As a signature carries it (`TypeViews.data`): a record's fields (`id`, `due?`), literals (`=a`), nothing to list. */
function print(s: Shape): string[] | undefined {
  if (s.k === "open") return undefined;
  if (s.k === "keys" && s.keys.length <= 32) return s.keys.map(k => `=${k[0]}`);
  if (s.k === "rec" && s.fields.every(f => f.data) && s.fields.length <= 32 && s.fields.length) return s.fields.map(f => f.name + (f.optional ? "?" : ""));
  return s.k !== "rec" || data(s) ? [] : undefined;
}
function readShape(xs: string[] | undefined): Shape {
  if (!xs) return OPEN;
  if (!xs.length) return DATA;
  if (xs[0].startsWith("=")) return { k: "keys", keys: xs.map(x => [x.replace(/^=+/, ""), false]) };
  return { k: "rec", fields: xs.map(x => ({ name: x.replace(/\?+$/, ""), optional: x.endsWith("?"), data: true })) };
}
/** `A | B` */
function either(xs: Shape[]): Shape {
  if (xs.length === 1) return xs[0];
  if (!xs.every(data)) return OPEN;
  if (xs.every(isKeys)) return { k: "keys", keys: xs.flatMap(x => x.keys) };
  return xs.every(x => x.k === "keys" || x.k === "prim") ? PRIM : DATA;
}
/** `A & B` */
function both(a: Shape, b: Shape): Shape {
  if (a.k === "rec" && b.k === "rec") {
    const out = a.fields.map(f => ({ ...f }));
    for (const f of b.fields) {
      const x = out.find(x => x.name === f.name);
      if (x) { x.optional &&= f.optional; x.data &&= f.data; } else out.push(f);
    }
    return { k: "rec", fields: out };
  }
  if (a.k === "open" || b.k === "open") return OPEN;
  if (isKeys(a) && isKeys(b)) return anyKey(a.keys) ? b : anyKey(b.keys) ? a : { k: "keys", keys: a.keys.filter(k => b.keys.some(x => x[0] === k[0])) };
  // a primitive with a brand, `string & { __brand: "id" }`
  if (a.k === "keys" || a.k === "prim") return parts(b) ? a : OPEN;
  if (b.k === "keys" || b.k === "prim") return parts(a) ? b : OPEN;
  return when(parts(a) && parts(b));
}
/** `keyof A` */
const keysOf = (a: Shape): Shape => a.k === "rec" ? { k: "keys", keys: a.fields.map(f => [f.name, f.optional]) } : PRIM;
/** `{ [K in keys]: value }` */
function mapped(keys: Shape, value: boolean, optional: boolean | undefined): Shape {
  if (!isKeys(keys)) return OPEN;
  return { k: "rec", fields: keys.keys.map(([name, opt]) => ({ name, optional: name !== "*" && (optional ?? opt), data: value })) };
}
/** `A[K]` */
function atKey(a: Shape, key: Shape, number: boolean): Shape {
  if (a.k === "data" && number) return a;   // a list's item (`["map"]` is a method)
  return a.k === "rec" && isKeys(key) ? when(key.keys.every(k => a.fields.some(f => f.name === k[0] && f.data))) : OPEN;
}
/** The record's fields named (`Pick`), or the others (`Omit`). */
function part(a: Shape, key: Shape, named: boolean): Shape {
  if (a.k !== "rec" || !isKeys(key) || anyKey(key.keys) || a.fields.some(f => f.name === "*")) return OPEN;
  return { k: "rec", fields: a.fields.filter(f => key.keys.some(k => k[0] === f.name) === named) };
}
/** The literals another type has (`Extract`), or the others (`Exclude`). */
function choose(a: Shape, b: Shape, named: boolean): Shape {
  if (isKeys(a) && isKeys(b) && !anyKey(a.keys) && !anyKey(b.keys)) return { k: "keys", keys: a.keys.filter(k => b.keys.some(x => x[0] === k[0]) === named) };
  return data(a) ? a : OPEN;
}
function optionally(a: Shape, to: boolean): Shape {
  if (a.k === "rec") return { k: "rec", fields: a.fields.map(f => ({ ...f, optional: to && f.name !== "*" })) };
  return a.k === "data" && to ? OPEN : a;   // which of its fields a function has is not known
}
/** A type nothing here declares. */
function builtin(name: string, args: Shape[]): Shape {
  const arg = (i: number) => args[i] ?? OPEN, all = args.every(data);
  switch (name) {
    case "string": case "number": case "symbol": case "PropertyKey": return ANY_KEY();
    case "boolean": case "bigint": case "null": case "undefined": case "void": case "true": case "false": return PRIM;
    case "never": return { k: "keys", keys: [] };
    case "Array": case "ReadonlyArray": case "Set": case "ReadonlySet": case "Promise": case "PromiseLike": case "Map": case "ReadonlyMap": return when(args.length > 0 && all);
    case "Awaited": case "Readonly": case "NonNullable": return arg(0);
    case "Record": return mapped(arg(0), data(arg(1)), undefined);
    case "Partial": return optionally(arg(0), true);
    case "Required": return optionally(arg(0), false);
    case "Pick": return part(arg(0), arg(1), true);
    case "Omit": return part(arg(0), arg(1), false);
    case "Extract": return choose(arg(0), arg(1), true);
    case "Exclude": return choose(arg(0), arg(1), false);
  }
  if (all && ["Uppercase", "Lowercase", "Capitalize", "Uncapitalize"].includes(name)) return ANY_KEY();
  return when(all && (PLATFORM.has(name) || name.endsWith("Element") && ["HTML", "SVG", "MathML"].some(p => name.startsWith(p))));
}

type Tok = { s: string; nl: boolean };   // nl: a line break before it, which may end an object type's member
const isWord = (t: Tok | undefined) => !!t && /^[\p{L}_$\x80-\uffff]/u.test(t.s);
const isQuoted = (t: Tok | undefined) => !!t && /^["'`]/.test(t.s);
const isNumber = (t: Tok | undefined) => !!t && /^[0-9]/.test(t.s);
const PUNCT = ["...", "=>", "-?", "+?", "<", ">", "(", ")", "[", "]", "{", "}", ",", ";", ":", "?", "|", "&", ".", "=", "-", "+"];
/** Every token of `s`; comments are space. The crate's `ty::tokens`. */
function tokens(s: string): Tok[] {
  const out: Tok[] = [];
  let nl = false;
  for (let j = 0; j < s.length;) {
    if (/[\t\n\f\r ]/.test(s[j])) { nl ||= s[j] === "\r" || s[j] === "\n"; j++; continue; }
    const block = s.startsWith("/*", j);
    if (block || s.startsWith("//", j)) {
      const n = s.indexOf(block ? "*/" : "\n", j + 2), end = n < 0 ? s.length : n + (block ? 2 : 0);
      nl ||= s.slice(j, end).includes("\n");
      j = end;
      continue;
    }
    const at = j, c = s[j];
    if (c === '"' || c === "'" || c === "`") j = quotedEnd(s, j, []) ?? s.length;
    else if (/[0-9]/.test(c)) {
      while (j < s.length && /[A-Za-z0-9._]/.test(s[j])) j++;
      if (/[eE]/.test(s[j - 1]) && /[+-]/.test(s[j] ?? "") && /[0-9]/.test(s[j + 1] ?? "")) { j++; while (j < s.length && /[0-9]/.test(s[j])) j++; }
    } else if (/[\w$\x80-\uffff]/.test(c)) while (j < s.length && /[\w$\x80-\uffff]/.test(s[j])) j++;
    else j += PUNCT.find(p => s.startsWith(p, j))?.length ?? 1;
    out.push({ s: s.slice(at, j), nl });
    nl = false;
  }
  return out;
}

/** A type parameter list's names, constraints and defaults (`<K, const T extends string = "a">`). The crate's `type_param_list`. */
export function typeParamList(t: string): [string, string | undefined, string | undefined][] {
  const u = t.trim(), out: [string, string | undefined, string | undefined][] = [];
  for (let p of splitTop(u.startsWith("<") && u.endsWith(">") ? u.slice(1, -1) : u, ",")) {
    p = p.trim();
    for (const m of ["const ", "in ", "out "]) if (p.startsWith(m)) p = p.slice(m.length).trimStart();
    const n = /^[A-Za-z0-9_$]*/.exec(p)![0].length;
    if (!n) continue;
    // the first `=` outside a bracket that is no `=>`
    const rest = p.slice(n).trim();
    let depth = 0, eq = -1;
    for (let i = 0; i < rest.length && eq < 0; i++) {
      if (rest.startsWith("=>", i) || rest[i] === ">" && rest[i - 1] === "=") continue;
      if ("([{<".includes(rest[i])) depth++; else if (")]}>".includes(rest[i])) depth--;
      if (rest[i] === "=" && !depth) eq = i;
    }
    const before = eq < 0 ? rest : rest.slice(0, eq);
    out.push([p.slice(0, n), before.startsWith("extends") ? before.slice(7).trim() || undefined : undefined, eq < 0 ? undefined : rest.slice(eq + 1).trim() || undefined]);
  }
  return out;
}

/** Where an imported type is declared; `undefined`: not known. */
type From = { rx: string } | { js: string } | undefined;
// A single export lookup, with fixed typed mode and active assumptions.
// Type bodies start fresh lookups, keeping substitutions separate.
type Forwarding = { path: string[]; cuts: number; memo?: Map<string, { printed?: string[]; cost: number }> };
/** A type declaration: its parameters, each with its default, and its text; whether it is an interface. */
type Def = { params: [string, string | undefined][]; body: string; iface: boolean };
/** The names a file's types may use, and what each is. `exports`: those a file exports under another name or from another
 *  file (`own`: its own). `tparams`: each fn's and component's type parameters, with their constraints. */
type Names = { file: string; types: Map<string, Def[]>; imports: Map<string, [string, From]>; exports: Map<string, { name: string; own: boolean; from: From }>; stars: From[]; classes: Set<string>; tparams: Map<string, (string | undefined)[]> };
const noNames = (file: string): Names => ({ file, types: new Map(), imports: new Map(), exports: new Map(), stars: [], classes: new Set(), tparams: new Map() });
const push = <T,>(m: Map<string, T[]>, k: string, v: T) => { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); };
function typeDef(text: string, name: string): Def | undefined {
  let t = text.trimStart();
  for (const w of ["export", "declare"]) if (t.startsWith(w)) t = t.slice(w.length).trimStart();
  const iface = !t.startsWith("type");
  if (iface && !t.startsWith("interface")) return undefined;
  let body = t.slice(iface ? 9 : 4).trimStart();
  if (!body.startsWith(name)) return undefined;
  body = body.slice(name.length).trimStart();
  let params: Def["params"] = [];
  if (body.startsWith("<")) {
    const end = closesAt(body, 0); if (end === undefined) return undefined;
    params = typeParamList(body.slice(0, end + 1)).map(([n, , d]) => [n, d]);
    body = body.slice(end + 1).trimStart();
  }
  if (iface) { if (body.startsWith("extends")) body = body.slice(7); }
  else { if (!body.startsWith("=")) return undefined; body = body.slice(1); }
  return { params, body: body.trim(), iface };
}
function moduleNames(file: string, decls: Decl[]): Names {
  const s = noNames(file);
  const walk = (ds: Decl[]) => {
    for (const d of ds) {
      if (d.k === "typedecl") {
        const def = typeDef(d.text ?? "", d.name);
        if (def) push(s.types, d.name, def);
        if (d.exported) s.exports.set(d.name, { name: d.name, own: true, from: undefined });
      }
      else if (d.k === "error") s.classes.add(d.name);
      else if (d.k === "import") for (const n of d.names) {
        const from: From = d.resolved !== undefined ? { rx: d.resolved } : d.declared !== undefined ? { js: d.declared } : undefined;
        // An explicit public type supplies the type even if a same-named
        // value was forwarded first. A private type stays in s.types.
        if (!d.reexport) s.imports.set(n.alias, [n.name, from]);
        else if (d.typeOnly || !s.exports.has(n.alias)) s.exports.set(n.alias, { name: n.name, own: false, from });
      }
      else if (d.k === "fn" || d.k === "component") {
        for (const [n, c] of d.tparams ? typeParamList(d.tparams) : []) push(s.tparams, n, c);
        walk(d.decls);
      }
    }
  };
  walk(decls);
  return s;
}
function jsNames(file: string, decls: JsDecl[]): Names {
  const s = noNames(file);
  for (const d of decls) {
    if (d.kind === "type") { const def = typeDef(d.text ?? "", d.name); if (def) push(s.types, d.name, def); }
    else if (d.kind === "error") s.classes.add(d.name);
    else if (d.kind === "from") {
      const from: From = d.path ? { js: d.path } : undefined;
      if (!d.exported) s.imports.set(d.name, [d.of, from]);
      else if (d.name === "*") s.stars.push(from);
      else if (!s.exports.has(d.name)) s.exports.set(d.name, { name: d.of, own: d.path === undefined, from });
    }
  }
  for (const name of s.types.keys()) if (!s.exports.has(name)) s.exports.set(name, { name, own: true, from: undefined });
  return s;
}
/** A type being read: whether it is taken as data where it reaches itself, and whether it did. */
type Active = { file: string; name: string; data: boolean; met: boolean };
/** A declared type where it is written (2026-12-21): its text, and the names it may use. The crate's `TypeAt`. */
export type TypeAt = { text: string; names: Names };
/** One type with no operator around it: a name with its arguments, a record, a tuple, a group, a list of one. */
const primary = (t: string): boolean => {
  while (t.endsWith("[]")) t = t.slice(0, -2).trimEnd();
  if (/^[\w$]+$/.test(t)) return true;
  const at = /^[\w$]+\s*</.test(t) ? t.indexOf("<") : /^[({[]/.test(t) ? 0 : undefined;
  return at !== undefined && closesAt(t, at) === t.length - 1;
};
type ScopeOpts = { sigs?: Map<string, ModSig>; declarations?: Map<string, JsDecl[]> };

/** The names this module's declared types may use. The crate's `TypeScope`. */
export class TypeScope {
  private files = new Map<string, Names>();
  private memo = new Map<string, Shape>();
  private fuel = FUEL;
  /** (`typed`) a function, a class's value and a type parameter are read as data: what is left open is `any`, or not known */
  asTyped = false;
  private own: Names; private opts: ScopeOpts; private programs: Map<string, Program> | undefined;
  private constructor(own: Names, opts: ScopeOpts, programs?: Map<string, Program>) { this.own = own; this.opts = opts; this.programs = programs; }
  static module(decls: Decl[], opts: ScopeOpts & { file?: string }): TypeScope { return new TypeScope(moduleNames(opts.file ?? "", decls), opts); }
  /** The modules read together (`typeSignatures`): a type that reaches itself through two modules is then seen whole. */
  static among(programs: Map<string, Program>, opts: ScopeOpts): TypeScope { return new TypeScope(noNames(""), opts, programs); }

  /** (2026-12-18, follow-ups 3) a bare type parameter (`T`), no type or import of this module's of that name: a value of it
   *  is checked by TypeScript against each type it is given to (`Value.checked`). */
  typeParam(t: string | undefined): boolean {
    const n = t?.trim();
    return n !== undefined && this.own.tparams.has(n) && !this.own.types.has(n) && !this.own.imports.has(n);
  }
  /** Whether a value of the declared type `t` holds no function. None written is not data. */
  data(t: string | undefined): boolean { return data(this.shape(t)); }
  private shape(t: string | undefined): Shape {
    const u = t?.trim();
    if (!u) return OPEN;
    const key = (this.asTyped ? "t" : "d") + u;
    let v = this.memo.get(key);
    if (!v) { this.fuel = FUEL; this.memo.set(key, v = this.read(u, this.own, [], [], false)); }
    return v;
  }
  /** Whether no part of the type is `any`, nor one that cannot be read. (A parameter of a function type is not asked.) */
  typed(t: string): boolean {
    this.asTyped = true;
    const s = this.shape(t);
    this.asTyped = false;
    return parts(s);
  }
  /** Whether each type argument written at a call, `A, B`, is data. */
  allData(args: string): boolean { return splitTop(args, ",").every(t => this.data(t)); }
  /** Whether what this module imports as `name` from a declared JS or TypeScript file, or what calling it answers, is `typed`,
   *  and whether it is generic; none where it is not from one. */
  imported(name: string): [boolean, boolean] | undefined {
    const [n, from] = this.own.imports.get(name) ?? ["", undefined];
    if (!from || !("js" in from)) return undefined;
    const ds = this.opts.declarations?.get(from.js) ?? [];
    let typed: boolean | undefined, generic = false;
    for (const d of ds) {
      if ((d.kind !== "fn" && d.kind !== "value") || d.name !== n) continue;
      const t = d.kind === "fn" ? d.ret : d.type, params = d.kind === "fn" && d.tparams ? typeParamList(d.tparams) : [];
      generic ||= params.length > 0;
      this.fuel = FUEL;
      this.asTyped = true;
      const known = t !== undefined && data(this.read(t, this.file(from.js, () => jsNames(from.js, ds)), params.map(([p]) => [p, DATA]), [], false));
      this.asTyped = false;
      typed = (typed ?? true) && known;
    }
    return [typed ?? false, generic];
  }
  /** What the type this module exports as `name` is to its importers. */
  exported(name: string): string[] | undefined { this.fuel = FUEL; return print(this.given(this.own, name, [])); }
  /** What the module `path` exports as `name`. */
  exportedBy(path: string, name: string): string[] | undefined { this.fuel = FUEL; return print(this.from({ rx: path }, name, [])); }

  /** A type this module writes. */
  written(text: string): TypeAt { return { text, names: this.own }; }
  /** The one type `t` is beside `null` and `undefined`, past the names of aliases (one with no parameters, of this module or
   *  a TypeScript file it imports from) and past a type parameter's constraint. Undefined: not read here. */
  private resolved(t: TypeAt, depth = 0): TypeAt | undefined {
    if (depth > 16) return undefined;
    const ms = tyMembers(t.text, true);
    let text = ms.length === 1 ? ms[0] : "";
    while (/^readonly\s/.test(text)) text = tyMembers(text.slice(8), false).length === 1 ? tyMembers(text.slice(8), false)[0] : "";
    if (!primary(text)) return undefined;
    if (!/^[\w$]+$/.test(text)) return { text, names: t.names };
    const at = this.defined(text, t.names);
    if (!at) return undefined;
    if (!("body" in at)) return { text, names: at.names };
    return at.body === undefined ? undefined : this.resolved({ text: at.body, names: at.names }, depth + 1);
  }
  /** Where the type name `name` is declared, with what it stands for there: an alias's body or a type parameter's constraint
   *  (`body` undefined: neither can be read here; no `body`: it is no such name). Undefined in all: an import not followed
   *  here. The crate's `defined`. */
  private defined(name: string, names: Names): { names: Names; body?: string | undefined } | undefined {
    const imported = names.imports.get(name);
    if (imported) {
      const from = imported[1];
      if (!from || !("js" in from)) return undefined;
      names = this.file(from.js, () => jsNames(from.js, this.opts.declarations?.get(from.js) ?? []));
      name = imported[0];
    }
    const defs = names.types.get(name);
    if (defs) return { names, body: defs.length === 1 && !defs[0].params.length ? defs[0].body : undefined };
    const cs = names.tparams.get(name);
    return cs ? { names, body: cs.length === 1 ? cs[0] : undefined } : { names };
  }
  /** Whether every value of the type `t` is a string, a number or a boolean (beside `null` and `undefined`): it holds nothing,
   *  whatever TypeScript was given. A record or a list may be a wider value. */
  scalar(t: TypeAt, depth = 0): boolean {
    if (depth > 16) return false;
    const ms = tyMembers(t.text, false);
    if (ms.length !== 1) return ms.length > 0 && ms.every(m => this.scalar({ text: m, names: t.names }, depth + 1));
    const text = ms[0];
    if (/^(string|number|boolean|null|undefined|true|false)$/.test(text) || /^["'\-\d]/.test(text) && !text.endsWith("]")) return true;
    if (!/^[\w$]+$/.test(text)) return false;
    // another module's, as its signature prints it: strings and numbers (`"data":["=*"]`)
    const [there, from] = t.names.imports.get(text) ?? ["", undefined];
    if (from && "rx" in from) { const d = this.exportedBy(from.rx, there); return !!d?.length && d.every(k => k.startsWith("=")); }
    const at = this.defined(text, t.names);
    return at?.body !== undefined && this.scalar({ text: at.body, names: at.names }, depth + 1);
  }
  /** Whether every value of the type `t` is a list or a primitive, whatever a list holds: a list method called on one is the
   *  built-in. */
  listed(t: TypeAt): boolean {
    const r = this.resolved(t)?.text;
    return r !== undefined && (r.endsWith("[]") || r.startsWith("[") || /^(Readonly)?Array\s*</.test(r) || r === "string" || r === "number" || r === "boolean");
  }
  /** Whether two types say the same of a value's methods. */
  alike(a: TypeAt, b: TypeAt): boolean { return this.listed(a) && this.listed(b) || a.text === b.text && a.names.file === b.names.file; }
  /** The type of a list's item (`*`), or of a record's field. */
  part(t: TypeAt, key: string): TypeAt | undefined {
    const r = this.resolved(t);
    if (!r) return undefined;
    const text = r.text.startsWith("{") && !r.text.endsWith("[]") ? tyFields(r.text.replace(/\n/g, ";"))?.find(f => f[0] === key)?.[1] : key === "*" ? tyStep(r.text, "elem") : undefined;
    return text === undefined ? undefined : { text, names: r.names };
  }

  private file(path: string, names: () => Names): Names { let n = this.files.get(path); if (!n) this.files.set(path, n = names()); return n; }
  /** What a file exports as `name`. A generic type's parameters are data there: an importer asks it of each argument. */
  private from(from: From, name: string, active: Active[], via: Forwarding = { path: [], cuts: 0 }): Shape {
    if (!from) return OPEN;
    let names: Names;
    if ("rx" in from) {
      const m = this.programs?.get(from.rx);
      if (!m) {
        const sig = this.opts.sigs?.get(from.rx), x = sig?.exports.get(name);
        const views: TypeViews | undefined = sig?.types?.get(name) ?? (x?.kind === "type" ? x.views : undefined);
        return readShape(views?.data);
      }
      names = this.file(from.rx, () => moduleNames(from.rx, m.decls));
    } else {
      const ds = this.opts.declarations?.get(from.js);
      if (!ds) return OPEN;
      names = this.file(from.js, () => jsNames(from.js, ds));
    }
    // Keep the forwarding path across local re-exports too. Reading a
    // declaration starts afresh and checks for recursion via `active`.
    const path = "rx" in from ? "rx:" + from.rx : "js:" + from.js;
    const key = JSON.stringify([path, name]);
    if (via.path.includes(key)) { via.cuts++; return OPEN; }
    const start = this.fuel, cached = via.memo?.get(key);
    if (cached && cached.cost <= start) {
      this.fuel -= cached.cost;
      return readShape(cached.printed);
    }
    const mark = via.cuts;
    via.path.push(key);
    const printed = print(this.given(names, name, active, via));
    via.path.pop();
    // A partial read spends all remaining fuel, so its positive cost
    // cannot fit again. Zero-start reads stay at zero.
    if (mark === via.cuts) via.memo?.set(key, { printed, cost: start - this.fuel });
    return readShape(printed);
  }
  private given(names: Names, name: string, active: Active[], via: Forwarding = { path: [], cuts: 0 }): Shape {
    const x = names.exports.get(name);
    if (x) return x.own ? this.named(names, x.name, undefined, active, via) : this.from(x.from, x.name, active, via);
    if (names.stars.length > 1) via.memo ??= new Map();
    const stars = names.stars.map(from => this.from(from, name, active, via)).filter(s => s.k !== "open");
    return stars.length ? either(stars) : OPEN;
  }
  /** The type `name` in a file, given its arguments (`undefined`: as it is exported). */
  named(names: Names, name: string, args: Shape[] | undefined, active: Active[], via?: Forwarding): Shape {
    const given = !args || args.every(data), typed = this.asTyped;
    const out: Shape[] = [];
    const defs = names.types.get(name);
    if (defs) out.push(this.declared(names, name, defs, args, active));
    // an import's own parameters are data where it is read
    const imp = names.imports.get(name);
    if (imp) out.push(given ? this.from(imp[1], imp[0], active, via) : OPEN);
    if (names.classes.has(name)) out.push(when(typed));
    // a type parameter is what it is given, which may have more than its constraint says unless that is a primitive
    for (const c of names.tparams.get(name) ?? []) {
      const s = c === undefined ? OPEN : this.read(c, names, [], active, false);
      out.push(s.k === "keys" || s.k === "prim" ? s : when(typed));
    }
    if (out.length) return either(out);
    // TypeScript gives neither where another type is asked, as it does `any`
    return typed && (name === "unknown" || name === "object") ? DATA : builtin(name, args ?? []);
  }
  /** A type declared in a file. One that reaches itself is data if it is with itself taken as data. */
  private declared(names: Names, name: string, defs: Def[], args: Shape[] | undefined, active: Active[]): Shape {
    const given = !args || args.every(data), on = active.find(a => a.name === name && a.file === names.file);
    if (on) { on.met = true; return when(on.data && given); }
    for (const taken of [true, false]) {
      const me: Active = { file: names.file, name, data: taken, met: false };
      active.push(me);
      let out: Shape | undefined;
      for (const d of defs) {
        const bound: [string, Shape][] = [];
        let known = true;
        for (const [i, [p, dflt]] of d.params.entries()) {
          const preset = () => dflt === undefined ? OPEN : this.read(dflt, names, [...bound], active, false);
          if (args) bound.push([p, args[i] ?? preset()]);
          else { known = known && (dflt === undefined || data(preset())); bound.push([p, DATA]); }
        }
        const s = known ? this.read(d.body, names, bound, active, d.iface) : OPEN;
        out = out ? both(out, s) : s;
      }
      active.pop();
      if (!me.met || out && data(out)) return out ?? OPEN;
    }
    return OPEN;
  }
  private read(text: string, names: Names, bound: [string, Shape][], active: Active[], iface: boolean): Shape {
    const toks = tokens(text);
    if (active.length > 64 || toks.length > this.fuel) { this.fuel = 0; return OPEN; }
    this.fuel -= toks.length;
    const r = new Reader(this, names, toks, bound, active), shape = iface ? r.interface() : r.ty();
    return shape && r.i === toks.length ? shape : OPEN;
  }
}

/** TypeScript's type grammar, read as the shape it says; `undefined`: not a type. The crate's `Reader`. */
class Reader {
  i = 0;
  private infer = false;       // whether what `infer` names is a part of data
  private choosing = true;     // whether `extends` here starts a conditional type
  private depth = 0;
  private scope: TypeScope; private names: Names; private toks: Tok[]; private bound: [string, Shape][]; private active: Active[];
  constructor(scope: TypeScope, names: Names, toks: Tok[], bound: [string, Shape][], active: Active[]) { this.scope = scope; this.names = names; this.toks = toks; this.bound = bound; this.active = active; }
  private s(k: number): string { return this.toks[this.i + k]?.s ?? ""; }
  private eat(s: string): boolean { const yes = this.s(0) === s; if (yes) this.i++; return yes; }
  private word(k: number): boolean { return isWord(this.toks[this.i + k]); }
  /** Past what the bracket here opens. */
  private skip(): boolean {
    let depth = 0;
    while (this.i < this.toks.length) {
      const s = this.s(0);
      depth += Number("([{<".includes(s)) - Number(")]}>".includes(s));
      this.i++;
      if (!depth) return true;
    }
    return false;
  }
  ty(): Shape | undefined {
    if (++this.depth > 100) return undefined;
    const out = this.tyHere();
    this.depth--;
    return out;
  }
  private tyHere(): Shape | undefined {
    const f = this.fn(); if (f) return f;
    const a = this.among("|"); if (!a) return undefined;
    if (!this.choosing || !this.eat("extends")) return a;
    const n = this.bound.length, { infer, choosing } = this;
    this.infer = data(a); this.choosing = false;
    if (!this.among("|")) return undefined;
    this.infer = infer; this.choosing = choosing;
    if (!this.eat("?")) return undefined;
    const t = this.ty(); if (!t) return undefined;
    this.bound.length = n;
    if (!this.eat(":")) return undefined;
    const e = this.ty(); if (!e) return undefined;
    return same(t, e) ? t : either([t, e]);
  }
  private among(op: "|" | "&"): Shape | undefined {
    this.eat(op);
    const xs: Shape[] = [];
    do { const x = op === "|" ? this.among("&") : this.operator(); if (!x) return undefined; xs.push(x); } while (this.eat(op));
    return op === "|" ? either(xs) : xs.reduce(both);
  }
  /** A function type here: `(…) => T`, `<T>(…) => T`, `new (…) => T`. */
  private fn(): Shape | undefined {
    const start = this.i;
    this.eat("abstract");
    const ctor = this.eat("new");
    if (this.s(0) === "<" && !this.skip()) return undefined;
    if (this.s(0) === "(") {
      if (!this.skip()) return undefined;
      if (this.eat("=>")) { const known = this.answer(); return known === undefined ? undefined : when(known); }
    }
    if (!ctor) this.i = start;
    return undefined;
  }
  /** Past what a function answers: a type, or `x is T`, `asserts x is T`. Whether the function is `typed`: no data otherwise. */
  private answer(): boolean | undefined {
    const typed = this.scope.asTyped;
    if (this.s(0) === "asserts" && this.word(1)) { this.i += 2; return this.eat("is") ? this.ty() && typed : typed; }
    if (this.s(1) === "is") this.i += 2;
    const t = this.ty();
    return t && typed && (data(t) || t.k === "rec");
  }
  private operator(): Shape | undefined {
    const f = this.fn(); if (f) return f;
    if (this.eat("readonly")) return this.operator();
    if (this.eat("keyof")) { const a = this.operator(); return a && keysOf(a); }
    if (this.s(0) === "unique" && this.s(1) === "symbol") { this.i += 2; return PRIM; }
    if (this.s(0) === "infer" && this.word(1) && this.s(1) !== "extends") {
      const part = when(this.infer);
      this.bound.push([this.s(1), part]);
      this.i += 2;
      if (this.eat("extends") && !this.among("|")) return undefined;
      return part;
    }
    let a = this.primary();
    while (a && this.s(0) === "[" && !this.toks[this.i].nl) {
      this.i++;
      if (this.eat("]")) { a = when(data(a)); continue; }
      const number = this.s(0) === "number" && this.s(1) === "]", choosing = this.choosing;
      this.choosing = true;
      const k = this.ty(); if (!k) return undefined;
      this.choosing = choosing;
      if (!this.eat("]")) return undefined;
      a = atKey(a, k, number);
    }
    return a;
  }
  private primary(): Shape | undefined {
    const choosing = this.choosing;
    this.choosing = true;
    const out = this.primaryHere();
    this.choosing = choosing;
    return out;
  }
  private primaryHere(): Shape | undefined {
    const t = this.toks[this.i]; if (!t) return undefined;
    this.i++;
    if (t.s === "(") { const x = this.ty(); return x && this.eat(")") ? x : undefined; }
    if (t.s === "[") {
      let all = true;
      while (!this.eat("]")) {
        this.eat("...");
        if (this.word(0) && (this.s(1) === ":" || this.s(1) === "?" && this.s(2) === ":")) { this.i++; this.eat("?"); this.i++; }
        const x = this.ty(); if (!x) return undefined;
        all &&= data(x);
        this.eat("?");
        if (!this.eat(",")) { if (!this.eat("]")) return undefined; break; }
      }
      return when(all);
    }
    if (t.s === "{") return this.record();
    if (t.s === "-") { const n = this.toks[this.i]; if (!n) return undefined; this.i++; return isNumber(n) ? PRIM : undefined; }
    if (isQuoted(t)) {
      const inner = t.s.slice(1, -1);
      if (t.s[0] === "`" && inner.includes("${")) return ANY_KEY();
      return /[\\?=*]/.test(inner) ? PRIM : { k: "keys", keys: [[inner, false]] };
    }
    if (isNumber(t)) return { k: "keys", keys: [[t.s, false]] };
    if (!isWord(t) || ["extends", "new", "is", "in", "as"].includes(t.s)) return undefined;
    // `typeof x`, `import("m").T`, `NS.T`: not read
    let known = !["typeof", "import", "this"].includes(t.s);
    if (t.s === "typeof") this.i++;
    if (this.s(0) === "(" && !known && !this.skip()) return undefined;
    while (this.eat(".")) { known = false; this.i++; }
    const args: Shape[] = [];
    if (this.s(0) === "<" && !this.toks[this.i].nl) {
      this.i++;
      while (!this.eat(">")) { const a = this.ty(); if (!a) return undefined; args.push(a); if (!this.eat(",")) { if (!this.eat(">")) return undefined; break; } }
    }
    if (!known) return OPEN;
    const b = this.bound.findLast(b => b[0] === t.s);
    return b ? b[1] : this.scope.named(this.names, t.s, args, this.active);
  }
  /** What an interface extends, and its record. */
  interface(): Shape | undefined {
    let out: Shape | undefined;
    for (;;) {
      const last = this.s(0) === "{", s = this.primary();
      if (!s) return undefined;
      out = out ? both(out, s) : s;
      if (last) return out;
      this.eat(",");
    }
  }
  /** The members after `{`. */
  private record(): Shape | undefined {
    // a mapped type, `{ readonly [K in T as U]-?: V }`
    const start = this.i;
    if (this.s(0) === "+" || this.s(0) === "-") this.i++;
    this.eat("readonly");
    if (this.s(0) === "[" && this.word(1) && this.s(2) === "in") {
      const name = this.s(1);
      this.i += 3;
      let keys = this.ty(); if (!keys) return undefined;
      this.bound.push([name, keys]);
      if (this.eat("as")) { if (!this.ty()) return undefined; keys = OPEN; }
      if (!this.eat("]")) return undefined;
      const optional = this.eat("-?") ? false : this.eat("?") || this.eat("+?") ? true : undefined;
      const value = this.eat(":") ? this.ty() : OPEN; if (!value) return undefined;
      this.bound.pop();
      this.eat(";"); this.eat(",");
      return this.eat("}") ? mapped(keys, data(value), optional) : undefined;
    }
    this.i = start;
    const fields: Field[] = [], ends = [":", "?", "(", ",", ";", "}", "<"];
    let callable = false;
    while (!this.eat("}")) {
      if (this.s(0) === "readonly" && !ends.includes(this.s(1))) this.i++;
      if ((this.s(0) === "get" || this.s(0) === "set") && !ends.includes(this.s(1))) this.i++;
      const call = this.s(0) === "(" || this.s(0) === "<" || this.s(0) === "new" && (this.s(1) === "(" || this.s(1) === "<");
      let name = "";
      if (call) { callable = true; this.eat("new"); }
      else if (this.s(0) === "[") {
        // an index signature, or a computed name
        name = this.word(1) && this.s(2) === ":" ? "*" : this.s(1).replace(/^["']+|["']+$/g, "");
        if (!this.skip()) return undefined;
      } else {
        const t = this.toks[this.i];
        if (!isWord(t) && !isQuoted(t) && !isNumber(t)) return undefined;
        name = t.s.replace(/^["']+|["']+$/g, "");
        this.i++;
      }
      const optional = this.eat("?");
      let known = false;
      if (this.s(0) === "(" || this.s(0) === "<") {
        if (this.s(0) === "<" && !this.skip()) return undefined;
        if (this.s(0) !== "(" || !this.skip()) return undefined;
        if (this.eat(":")) { const a = this.answer(); if (a === undefined) return undefined; known = a; }
      } else if (this.eat(":")) { const t = this.ty(); if (!t) return undefined; known = data(t); }
      // a field written twice is both
      if (!call) fields.push({ name, optional, data: known });
      if (!(this.eat(",") || this.eat(";") || this.toks[this.i]?.nl || this.s(0) === "}")) return undefined;
    }
    return callable ? when(this.scope.asTyped && fields.every(f => f.data)) : { k: "rec", fields };
  }
}
const same = (a: Shape, b: Shape) => JSON.stringify(a) === JSON.stringify(b);

// The types a relative TypeScript file declares at its top level, each with its text, and the names it imports and exports
// under another (`import type { Todo } from './api.ts'`). What it cannot read (a namespace, a package's types) is not known
// there. The crate's ts.rs.

/** The files an import names on TypeScript's side, in the order TypeScript tries them. */
export function tsCandidates(from: string): string[] {
  const sources: [string, string[]][] = [[".js", [".ts", ".tsx", ".d.ts"]], [".jsx", [".tsx", ".d.ts"]], [".mjs", [".mts", ".d.mts"]], [".cjs", [".cts", ".d.cts"]],
    [".ts", [".ts"]], [".tsx", [".tsx"]], [".mts", [".mts"]], [".cts", [".cts"]]];
  const x = sources.find(([ext]) => from.endsWith(ext));
  if (x) return x[1].map(e => from.slice(0, -x[0].length) + e);
  return [".ts", ".tsx", ".d.ts", "/index.ts", "/index.tsx", "/index.d.ts"].map(e => from.replace(/\/+$/, "") + e);
}
const wordCh = (c: string | undefined) => c !== undefined && /[\w$\x80-\uffff]/.test(c), blank = (c: string | undefined) => c !== undefined && /[\t\n\f\r ]/.test(c);
/** `src` with its comments, literals' text and regular expressions blank, at the same places. */
function code(src: string): string {
  const out = src.split("");
  for (let j = 0; j < src.length;) {
    const c = src[j];
    let end: number;
    if (src.startsWith("//", j)) { const n = src.indexOf("\n", j); end = n < 0 ? src.length : n; }
    else if (src.startsWith("/*", j)) { const n = src.indexOf("*/", j + 2); end = n < 0 ? src.length : n + 2; }
    else if (c === "/") {
      let k = j - 1;
      while (k >= 0 && blank(out[k])) k--;
      let from = k + 1;
      while (from > 0 && wordCh(out[from - 1])) from--;
      // a regular expression where an expression starts, not a division
      if (k >= 0 && !"(,=:[!&|?{};+-*%~^<>".includes(out[k]) && !["return", "typeof", "case", "in", "of", "delete", "void", "throw", "else", "do"].includes(out.slice(from, k + 1).join(""))) { j++; continue; }
      let cls = false;
      for (k = j + 1; k < src.length && src[k] !== "\n" && (cls || src[k] !== "/"); k++) { if (src[k] === "\\") k++; else if (src[k] === "[") cls = true; else if (src[k] === "]") cls = false; }
      end = src[k] === "/" ? k + 1 : j + 1;
    }
    // a literal's quotes stay
    else if (c === "`") end = quotedEnd(src, j, []) ?? src.length;
    else if (c === '"' || c === "'") { const e = quotedEnd(src, j, []); end = e === null || src.slice(j, e).includes("\n") ? j + 1 : e; }
    else { j++; continue; }
    end = Math.min(end, src.length);
    const quote = /["'`]/.test(c) && end > j + 1;
    for (let k = j; k < end; k++) if (out[k] !== "\n" && !(quote && (k === j || k + 1 === end))) out[k] = quote ? "_" : " ";
    j = end;
  }
  return out.join("");
}
/** The rows; none where the file's brackets do not match (it is not read as TypeScript reads it). */
export function tsTypes(src: string): JsDecl[] {
  const b = code(src), out: JsDecl[] = [];
  const space = (i: number) => { while (blank(b[i])) i++; return i; };
  const nameAt = (i: number) => { let k = i; while (wordCh(b[k])) k++; return b.slice(i, k); };
  const closes = (i: number): number | undefined => { let d = 0; for (let k = i; k < b.length; k++) { if ("({[".includes(b[k])) d++; else if (")}]".includes(b[k])) d--; if (!d) return k; } return undefined; };
  const row = (name: string, i: number, text: string) => { out.push({ kind: "type", name, line: b.slice(0, i).split("\n").length, text }); };
  for (let i = 0; i < b.length;) {
    if ("({[".includes(b[i])) { const k = closes(i); if (k === undefined) return []; i = k + 1; continue; }
    if (")}]".includes(b[i])) return [];
    if (!wordCh(b[i])) { i++; continue; }
    const w = nameAt(i), member = b.slice(0, i).trimEnd().endsWith("."), at = i, next = space(i + w.length);
    i += w.length;
    if (member) continue;
    const name = nameAt(next), after = space(next + name.length);
    if (w === "type" && name && (b[after] === "=" || b[after] === "<")) {
      const end = aliasEnd(b, after); if (end === undefined) return [];
      row(name, at, src.slice(at, end));
      i = end;
    } else if (w === "interface" && name) {
      const open = bodyAt(b, after), end = open === undefined ? undefined : closes(open); if (end === undefined) return [];
      row(name, at, src.slice(at, end + 1));
      i = end + 1;
    } else if (w === "enum" && name) row(name, at, `type ${name} = boolean`);
    else if ((w === "class" || w === "namespace" || w === "module") && name) row(name, at, `type ${name} = unknown`);
    else if (w === "import" || w === "export") {
      // `import D, * as N, { A as B } from "x"`, `export { A as B } from "x"`, `export * from "x"`
      let k = next;
      if (name === "type" && (b[after] === "{" || b[after] === "*" || w === "import" && wordCh(b[after]) && nameAt(after) !== "from")) k = after;
      const exported = w === "export", names: [string, string][] = [], start = k;
      if (exported && b[k] !== "{" && b[k] !== "*") continue;
      while (k < b.length) {
        if (b[k] === "{") {
          const end = closes(k); if (end === undefined) return [];
          for (const p of splitTop(src.slice(k + 1, end), ",")) {
            let ws = p.split(/\s+/).filter(w => w && w !== "as");
            if (ws.length > 1 && ws[0] === "type") ws = ws.slice(1);
            if (ws.length) names.push([ws[ws.length - 1], ws[0]]);
          }
          k = end + 1;
        } else if (b[k] === "*") {
          const a = space(k + 1);
          if (nameAt(a) === "as") { const n = nameAt(space(a + 2)); names.push([n, "default"]); k = space(a + 2) + n.length; }
          else { names.push(["*", "*"]); k++; }
        } else if (b[k] === "," || blank(b[k])) k++;
        else if (wordCh(b[k]) && !exported && nameAt(k) !== "from") { const n = nameAt(k); names.push([n, "default"]); k += n.length; }
        else break;
      }
      let path: string | undefined;
      if (nameAt(k) === "from") {
        const q = space(k + 4), end = b[q] === '"' || b[q] === "'" ? b.indexOf(b[q], q + 1) : -1;
        if (end >= 0) { path = src.slice(q + 1, end); k = end + 1; }
      } else if (!exported) path = "";
      if (k > start) i = k;
      for (const [alias, of] of names) out.push({ kind: "from", name: alias, of, ...(path !== undefined && { path }), exported, line: b.slice(0, at).split("\n").length });
    }
  }
  return out;
}
/** An interface's `{`: past the `{ … }` of a type it extends (`extends Box<{ a: string }> {`). */
function bodyAt(b: string, from: number): number | undefined {
  const count = (s: string, x: string) => s.split(x).length - 1;
  let at = b.indexOf("{", from);
  while (at >= 0) { const s = b.slice(from, at); if (count(s, "<") - (count(s, ">") - count(s, "=>")) <= 0) return at; at = b.indexOf("{", at + 1); }
  return undefined;
}
/** Where a type alias's text ends: at its `;`, or at the line break that ends it. */
function aliasEnd(b: string, from: number): number | undefined {
  let depth = 0;
  for (let k = from; k < b.length; k++) {
    if ("([{<".includes(b[k])) depth++;
    else if (b[k] === ">" && b[k - 1] === "=") continue;
    else if (")]}>".includes(b[k])) { if (--depth < 0) return undefined; }
    else if (b[k] === ";" && !depth) return k;
    else if (b[k] === "\n" && !depth && memberBreak(b.slice(from), k - from)) {
      const before = b.slice(from, k).trimEnd(), after = b.slice(k).trimStart();
      if (!after.startsWith("extends") && !/(^|[^\w$\x80-\uffff])(extends|keyof|readonly|infer|is|typeof|unique)$/.test(before)) return k;
    }
  }
  return depth ? undefined : b.length;
}
