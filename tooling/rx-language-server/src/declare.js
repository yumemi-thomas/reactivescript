// `rx-declare`: a draft `.d.rx` for a JS module, from its TypeScript types (09 MO-8, MO-10, MO-11, MO-12). What the
// types show is written as rows: an accessor parameter or result is `ref`, a function of props to a JSX element is a
// component, a `JSX.Element` prop is a `View`, a component-typed prop or result is `Component`, a tuple result keeps
// its `ref` parts, an `Error` subclass is an `error`. What types cannot show is left for a person, as a `TODO` comment
// on the line it concerns: whether a hook reads a context (`uses(…)`), whether a result's field waits or throws when
// read (`pending fails(…)`), what a promise rejects with. Drafts leave functions io.
// `rx-tsc` then checks the draft against the same types (spec/13 TY-6).
const path = require("node:path");

function optionalParameter(p) {
  const d = p.valueDeclaration?.resolve();
  return !!(d?.questionToken || d?.initializer);
}
function minArgs(sig) {
  return sig.getParameters().reduce((n, p, i) => optionalParameter(p) || p.valueDeclaration?.resolve()?.dotDotDotToken ? n : i + 1, 0);
}
function promisedType(checker, type) {
  if (!type.getProperty("then")) return;
  const result = checker.getAwaitedType(type);
  if (result && result.id !== type.id) return result;
}


/** A type's text, kept where it names nothing the draft cannot see; `any` otherwise (types are text to the checker). */
const KNOWN = new Set(["Promise", "Record", "Array", "ReadonlyArray", "Partial", "Readonly", "View", "Component", "Error", "Date", "Map", "Set", "Element", "HTMLElement", "ShadowRoot", "Event"]);
function text(ts, checker, t) {
  if (isJsxElement(ts, checker, t)) return "View";
  if (checker.isArrayType(t) && isJsxElement(ts, checker, checker.getTypeArguments(t)[0])) return "View[]";
  const s = checker.typeToString(t, undefined, ts.TypeFormatFlags.NoTruncation | ts.TypeFormatFlags.InTypeAlias);
  const names = s.replace(/"[^"]*"|'[^']*'/g, "").match(/\b[A-Z][A-Za-z0-9_$]*\b/g) ?? [];
  return names.every(n => KNOWN.has(n)) && !/=>/.test(s) ? s : "any";
}

/** An accessor: one call signature, no parameters (Solid's `Accessor<T>`). Returns what it reads, or undefined. */
function accessorOf(ts, checker, t) {
  t = checker.getNonNullableType(t);
  // `MaybeAccessor<T>` (`T | Accessor<T>`): it takes an accessor, so `.rx` passes one (a live value, MO-10a)
  if (t.flags & ts.TypeFlags.Union) { const a = t.getTypes().map(x => accessorOf(ts, checker, x)).find(Boolean); if (a) return a; }
  if (t.getConstructSignatures().length || t.getProperties().length) return undefined;
  const sigs = t.getCallSignatures();
  if (sigs.length !== 1 || sigs[0].getParameters().length) return undefined;
  const r = sigs[0].getReturnType();
  return r.flags & ts.TypeFlags.Void ? undefined : r;   // `() => void` is a callback, not an accessor
}
// Solid's JSX.Element is a union with null and undefined: its name, not its members, says it is an element
// (by its declaration: the DOM's `Element`, `HTMLElement`, a function of an element, are not)
const isJsxElement = (ts, checker, t) => {
  const u = checker.getNonNullableType(t);
  for (const x of [t, u]) {
    const sym = x.getAliasSymbol() ?? x.getSymbol();
    const file = sym?.declarations?.[0]?.path ?? "";
    if (sym?.name === "Element" && !/\/(?:typescript\/lib|@tsrs\/[^/]+)\/lib\./.test(file)) return true;
  }
  return false;
};
const isElement = isJsxElement;
/** A component: a callable whose signatures take at most props and give a JSX element. */
function isComponent(ts, checker, t) {
  const sigs = checker.getNonNullableType(t).getCallSignatures();
  return sigs.length > 0 && sigs.every(s => s.getParameters().length <= 1 && (isElement(ts, checker, s.getReturnType()) || writtenElement(ts, checker, s)));
}
// A result written `JSX.Element` that TypeScript cannot resolve from here (`import("solid-js/web").JSX.Element` where
// that module is not installed under that name: TanStack Router's `Outlet`) reads as `any`; the declaration still says
// an element (the bench's finding 7: `<Outlet />` was undeclared in every generated draft)
function writtenElement(ts, checker, sig) {
  const r = sig.getReturnType();
  if (!(r.flags & ts.TypeFlags.Any)) return false;
  const node = sig.declaration?.resolve()?.type;
  return !!node && /\bJSX\.Element$/.test(node.getText().replace(/\s+/g, ""));
}
// a plain function: callable, with nothing else on it (a callable with properties, like a form action, is a value)
const isFn = (checker, t) => { const u = checker.getNonNullableType(t); return u.getCallSignatures().length > 0 && !u.getProperties().length; };

// A callback may explicitly accept a promise result, including T | Promise<T>.
// Preserve that permission only when every callable alternative supports it.
// TypeScript still checks the actual result and parameter types at each call.
function promiseCallback(ts, checker, type) {
  const value = checker.getNonNullableType(type);
  const alternatives = value.isUnionType() ? value.getTypes() : [value];
  const calls = alternatives.flatMap(t => t.getCallSignatures());
  if (!calls.length || !calls.every(call => {
    const result = call.getReturnType();
    const parts = result.isUnionType() ? result.getTypes() : [result];
    return parts.some(p => !(p.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown | ts.TypeFlags.TypeParameter)) &&
      promisedType(checker, p));
  })) return;
  const args = calls.some(call => call.getParameters().length) ? "...args: any[]" : "";
  return `(${args}) => Promise<any>`;
}

function propText(ts, checker, p, at) {
  const t = checker.getTypeOfSymbolAtLocation(p, at);
  const opt = p.flags & ts.SymbolFlags.Optional ? "?" : "";
  const fnSigs = checker.getNonNullableType(t).getCallSignatures();
  if (p.name === "children" && fnSigs.length && fnSigs.every(s => isElement(ts, checker, s.getReturnType())))
    return `children${opt}: (${fnSigs[0].getParameters().map(q => `${q.name}: any`).join(", ")}) => View`;   // MO-11k: a render prop, written `{view (…) { … }}`
  if (isComponent(ts, checker, t) && !isElement(ts, checker, t)) return `${p.name}${opt}: Component`;
  if (/^(as|component)$/.test(p.name) && checker.getNonNullableType(t).isUnionType() && checker.getNonNullableType(t).getTypes().some(u => isComponent(ts, checker, u))) return `${p.name}${opt}: string | Component`;   // a polymorphic \`as\`: a tag or a component (MO-11c)
  if (isElement(ts, checker, t)) return `${p.name}${opt}: View`;
  if (isFn(checker, t)) return `${p.name}${opt}: ${promiseCallback(ts, checker, t) ?? "(...args: any[]) => any"}`;   // a callback (MO-10g)
  return `${p.name}${opt}: ${text(ts, checker, t)}`;
}

/** An options object the library declares (not a primitive's methods, a class instance or an array): its callbacks matter. */
function ownObject(ts, t, checker) {
  if (!(t.flags & ts.TypeFlags.Object) || t.getCallSignatures().length) return false;
  if (checker && (checker.isTupleType(t) || checker.isArrayType(t))) return false;   // a tuple (a Signal) or an array is written whole
  if (t.getProperties().some(q => q.name.startsWith("__@"))) return false;          // an iterable (`[Symbol.iterator]`) is not a record
  if (t.getSymbol()?.flags & ts.SymbolFlags.Class) return false;
  const decl = t.getSymbol()?.declarations?.[0];
  const file = decl?.path ?? "";
  return !!t.getProperties().length && !/\/(?:typescript\/lib|@tsrs\/[^/]+)\/lib\./.test(file) && !t.getProperties().some(q => q.name.startsWith("#"));
}
const RESERVED = new Set(["ref", "signal", "fn", "pure", "component", "context", "error", "type", "const", "export",
  // names a module (strict mode) refuses as parameters: `typeof setTimeout` declares `...arguments: any[]` (TS1100)
  "arguments", "eval"]);
/** A parameter's name as a row writes it: a row word or a name strict mode refuses gets a `_`. */
const paramName = n => RESERVED.has(n) ? `${n}_` : n;
/** MO-10h: a Solid signal, `[getter, setter]` (Solid 2's getter is a branded accessor): what it holds, or undefined. A type
 *  parameter is looked at through its constraint, a union through its members. */
function signalOf(ts, checker, t) {
  const c = t.flags & ts.TypeFlags.TypeParameter ? checker.getBaseConstraintOfType(t) : t;
  if (!c) return undefined;
  if (c.flags & ts.TypeFlags.Union) { for (const u of c.getTypes()) { const r = signalOf(ts, checker, u); if (r) return r; } return undefined; }
  if (!checker.isTupleType(c)) return undefined;
  const [get, set] = checker.getTypeArguments(c);
  const g = get && checker.getNonNullableType(get).getCallSignatures().find(x => !x.getParameters().length);
  if (!g || !set || !checker.getNonNullableType(set).getCallSignatures().length) return undefined;
  return g.getReturnType();
}
function paramText(ts, checker, p, at, generic = false) {
  const t = checker.getTypeOfSymbolAtLocation(p, at);
  const opt = optionalParameter(p) ? "?" : "";   // MO-8e
  const name = paramName(p.name);   // a parameter's name is only a name: never a row word (`ref`)
  const held = signalOf(ts, checker, t);
  if (held) return `signal ${name}${opt}: ${text(ts, checker, held)}`;   // MO-10h: the program passes the value, the compiler the signal
  const asyncCallback = isFn(checker, t) && promiseCallback(ts, checker, t);
  if (asyncCallback) return `${name}${opt}: ${asyncCallback}`;
  const read = accessorOf(ts, checker, t);
  if (read) return `ref ${name}${opt}: ${text(ts, checker, read)}`;
  // a callback (MO-10g); one whose type is a predicate, or ranges over the signature's type parameters, is written `any`
  if (isFn(checker, t)) return checker.getNonNullableType(t).getCallSignatures().some(s => checker.getTypePredicateOfSignature?.(s)) ? `${name}${opt}: any` : `${name}${opt}: (...args: any[]) => any`;
  const obj = checker.getNonNullableType(t);
  if (ownObject(ts, obj, checker) && obj.getProperties().some(q => isFn(checker, checker.getTypeOfSymbolAtLocation(q, at)))) {
    return `${name}${opt}: { ${obj.getProperties().map(q => propText(ts, checker, q, at)).join("; ")} }`;   // its callbacks are typed as functions
  }
  return `${name}${opt}: ${text(ts, checker, opt ? checker.getNonNullableType(t) : t)}`;   // `?` already says it may be absent
}

/** What a type may also be: ` | undefined`, ` | null`, from its union members. */
const nullish = (ts, t) => !(t.flags & ts.TypeFlags.Union) ? "" : (t.getTypes().some(x => x.flags & ts.TypeFlags.Undefined) ? " | undefined" : "") + (t.getTypes().some(x => x.flags & ts.TypeFlags.Null) ? " | null" : "");
function isDisposer(ts, t) {
  const calls = t.getCallSignatures();
  return calls.length === 1 && !calls[0].getParameters().length && !!(calls[0].getReturnType().flags & ts.TypeFlags.Void);
}
// A zero-argument async command must never be auto-invoked by reading
// its binding. Restrict this to a single, unambiguous calling convention.
function asyncCommand(ts, checker, type, at) {
  if (!isFn(checker, type)) return;
  const calls = type.getCallSignatures();
  if (calls.length !== 1 || calls[0].getParameters().length) return;
  const result = promiseResult(ts, checker, calls[0].getReturnType(), at);
  if (result) return "() => " + result;
}

function resultText(ts, checker, t, todos, generic = false, at) {
  if (isDisposer(ts, t)) return "() => void";
  if (isComponent(ts, checker, t) && !isElement(ts, checker, t)) return "Component";
  const command = asyncCommand(ts, checker, t, at);
  if (command) return command;
  const read = accessorOf(ts, checker, t);
  if (read) return `ref ${text(ts, checker, read)}`;
  if (isFn(checker, t)) return generic ? "any" : `((...args: any[]) => any)${nullish(ts, t)}`;   // a function part is io (MO-10b); it may be absent
  const tuple = checker.getNonNullableType(t);
  if (checker.isTupleType(tuple)) {
    const ro = tuple.getTarget().readonly ? "readonly " : "";   // MO-10b: `as const` results stay read-only
    if (generic && checker.getTypeArguments(tuple).some(x => setterText(ts, checker, x))) {
      todos.push("does the setter give its updater a draft? mark the updater's parameter draft only after checking");
      const parts = checker.getTypeArguments(tuple).map(x => asyncCommand(ts, checker, x, at) ?? setterText(ts, checker, x)
        ?? (accessorOf(ts, checker, x) ? "ref unknown" : isFn(checker, x) ? "(...args: never[]) => unknown" : "unknown"));
      return ro + "[" + parts.join(", ") + "]";
    }
    const parts = checker.getTypeArguments(tuple).map(x => {
      const command = asyncCommand(ts, checker, x, at);
      if (command) return command;
      const read = accessorOf(ts, checker, x);
      if (read) return `ref ${text(ts, checker, read)}`;
      return isFn(checker, x) ? (generic ? "any" : "(...args: any[]) => void") : text(ts, checker, x);
    });
    return ro + "[" + parts.join(", ") + "]";
  }
  const s = text(ts, checker, t);
  // An inaccessible type argument must not erase the promise boundary.
  if (promisedType(checker, t)) {
    todos.push(REJECT_Q);
    if (s === "any" && ["Promise", "PromiseLike"].includes(t.getSymbol()?.name))
      return promiseResult(ts, checker, t, at);
  }
  else if (ownObject(ts, t, checker)) {
    todos.push("is the result a store with fields that wait or throw when read? mark them `pending fails(<classes>)` (MO-10f)");
    // S-module-69 (2026-12-14, the misuse benchmark's finding 8): a method that answers a value is a question unless it
    // is marked `io`, and a promise is a value. Its types cannot say whether it reads (a fetch) or writes (a save), so the
    // draft asks; left as it is, a call while a view computes is accepted and runs on every recomputation
    const promised = t.getProperties().filter(p => {
      const pt = checker.getTypeOfSymbol(p);
      const calls = pt.getCallSignatures?.() ?? [];
      return calls.length > 0 && calls.every(c => !!promisedType(checker, c.getReturnType()));
    }).map(p => p.name);
    if (promised.length) todos.push(`${promised.map(n => `\`${n}\``).join(", ")} answer${promised.length > 1 ? "" : "s"} a promise: a command (a save, a send) or a question (a read)? if calling it writes, mark it \`${promised[0]}: io (…) => …\`, so a call while a view computes is refused (S-module-69); a read stays as it is`);
  }
  return s;
}

// Keep tuple setters recognizable even when their local aliases cannot be
// copied. In particular, preserve the position of an updater's callback.
// Only a reviewer can say whether its argument is a mutable draft.
function setterText(ts, checker, t) {
  const calls = t.getCallSignatures();
  if (calls.length !== 1 || calls[0].getParameters().length !== 1 || !(calls[0].getReturnType().flags & ts.TypeFlags.Void)) return;
  const [arg] = calls[0].getParameters();
  const inner = checker.getTypeOfSymbolAtLocation(arg, arg.valueDeclaration.resolve()).getCallSignatures();
  if (inner.length !== 1 || inner[0].getParameters().length !== 1) return;
  const result = inner[0].getReturnType();
  if (!(result.flags & ts.TypeFlags.Void) && !result.getTypes?.()?.some(t => t.flags & ts.TypeFlags.Void)) return;
  const [state] = inner[0].getParameters();
  if (!/^[\w$]+$/.test(state.name)) return;
  // A setter may consume a replacement value. Writing just void would tell
  // the compiler to erase the callback result. Bind the state type on the
  // callback because the overlay itself inherits the host's type parameters.
  if (result.flags & ts.TypeFlags.Void) return `(update: (${state.name}: unknown) => void) => void`;
  const input = checker.getTypeOfSymbolAtLocation(state, state.valueDeclaration.resolve());
  if (result.getTypes().every(x => x === input || x.flags & ts.TypeFlags.Void))
    return `(update: <T>(${state.name}: T) => T | void) => void`;
  const answer = text(ts, checker, result);
  if (answer !== "any") return `(update: (${state.name}: unknown) => ${answer}) => void`;
}

// A promise can resolve to an object carrying commands. Expose their
// calling convention while TypeScript supplies the precise instantiation.
// Stop at another async boundary, including recursive factory methods.
function promiseResult(ts, checker, t, at, insidePromise = false) {
  const payload = promisedType(checker, t);
  if (!payload) return;
  // A mapped type (`{ [K in keyof T]: Awaited<T[K]> }`) has the members of
  // whatever T becomes, not its own: TypeScript keeps the instantiation.
  const mapped = payload.flags & ts.TypeFlags.Object && payload.objectFlags & ts.ObjectFlags.Mapped;
  const members = !insidePromise && !mapped && membersOf(ts, checker, payload, at, false, true);
  const wrapper = t.getSymbol()?.name === "PromiseLike" ? "PromiseLike" : "Promise";
  return wrapper + "<" + (members || "unknown") + ">";
}

// Whether `type` mentions the type parameter `tp`: through type arguments,
// unions and the properties of an object, a few levels deep.
function mentions(ts, checker, type, tp, at, depth = 0, seen = new Set()) {
  if (!type || depth > 3 || seen.has(type)) return false;
  if (type === tp) return true;
  seen.add(type);
  const parts = [...(type.getTypes?.() ?? []), ...(type.getAliasTypeArguments() ?? []), ...(type.isTypeReference() ? checker.getTypeArguments(type) : [])];
  if (parts.some(x => mentions(ts, checker, x, tp, at, depth + 1, seen))) return true;
  if (!(type.flags & ts.TypeFlags.Object)) return false;
  return type.getProperties().slice(0, 40).some(p => mentions(ts, checker, checker.getTypeOfSymbolAtLocation(p, at), tp, at, depth + 1, seen));
}
// A type parameter, also as TypeScript writes it non-nullable (`T & {}`).
function typeParameter(ts, type) {
  if (type.flags & ts.TypeFlags.TypeParameter) return type;
  if (type.flags & ts.TypeFlags.Intersection) {
    const tps = type.getTypes().filter(x => x.flags & ts.TypeFlags.TypeParameter);
    const rest = type.getTypes().filter(x => !(x.flags & ts.TypeFlags.TypeParameter));
    if (tps.length === 1 && rest.every(x => x.flags & ts.TypeFlags.Object && !x.getProperties().length && !x.getCallSignatures().length)) return tps[0];
  }
}

// A shallow projection for the effect checker. TS retains the complete object,
// including overloads and generic types. Omit library-private members.
// An input's data field is kept when a callback field of the same record is
// given its type (a type parameter both name): the library passes it to that
// callback, so it may identify the callback's work (MO-10l, `notes`; `notes` null drafts no such field).
function membersOf(ts, checker, t, at, input, insidePromise = false, notes = []) {
  if (!t || (t.getSymbol()?.flags & ts.SymbolFlags.Class) || checker.isArrayType(t) || checker.isTupleType(t) || t.getCallSignatures().length ||
      !(t.flags & (ts.TypeFlags.Object | ts.TypeFlags.Union | ts.TypeFlags.Intersection))) return "";
  if ((t.isUnionType() || t.isIntersectionType()) && t.getTypes().some(x => !(x.flags & ts.TypeFlags.Object))) return "";
  const props = t.getProperties().filter(p => /^[a-zA-Z$][\w$]*$/.test(p.name));
  if (!props.length || props.length > 128) return "";
  const fields = [];
  const keyed = new Set();   // MO-10l: the callback fields a key field is given to
  let functions = 0;
  for (const p of props) {
    const value = checker.getTypeOfSymbolAtLocation(p, at);
    const optional = p.flags & ts.SymbolFlags.Optional;
    const u = checker.getNonNullableType(value);
    const callable = u.isUnionType() ? u.getTypes().find(v => v.getCallSignatures().length) : u;
    const calls = callable?.getCallSignatures() ?? [];
    const primitive = type => type.flags & ts.TypeFlags.BooleanLike ? "boolean" :
      type.flags & ts.TypeFlags.NumberLike ? "number" : type.flags & ts.TypeFlags.StringLike ? "string" :
      type.flags & ts.TypeFlags.Void ? "void" : undefined;
    let field;
    if (calls.length) {
      const sig = calls[0];
      if (input) {
        // Non-function alternatives can be data (a default value, a delay).
        // A unique symbol is commonly a sentinel disabling a callback.
        if (u.isUnionType() && u.getTypes().some(v => !v.getCallSignatures().length && !(v.flags & ts.TypeFlags.UniqueESSymbol))) continue;
        field = promiseCallback(ts, checker, u) ?? (calls.length === 1 && !sig.getParameters().length
          ? "() => " + (primitive(sig.getReturnType()) ?? "any") : "(...args: any[]) => any");
      } else {
        if (optional || calls.length !== 1 || !u.getCallSignatures().length) continue;
        const result = sig.getReturnType();
        if (props.length > 40 && !primitive(result)) continue;
        const args = minArgs(sig) ? "...args: never[]" : "";
        field = "(" + args + ") => " + (primitive(result) ?? promiseResult(ts, checker, result, at, insidePromise) ?? "unknown");
      }
      functions++;
    } else if (input && notes) {
      const tp = typeParameter(ts, checker.getNonNullableType(value));
      if (!tp) continue;
      // only a field the projection keeps as a callback: callable, with no data alternative
      const given = props.filter(q => q !== p).filter(q => {
        const f = checker.getNonNullableType(checker.getTypeOfSymbolAtLocation(q, at));
        if (f.isUnionType() && f.getTypes().some(v => !v.getCallSignatures().length && !(v.flags & ts.TypeFlags.UniqueESSymbol))) return false;
        return (f.isUnionType() ? f.getTypes() : [f]).flatMap(x => x.getCallSignatures())
          .some(sig => sig.getParameters().some(x => mentions(ts, checker, checker.getTypeOfSymbolAtLocation(x, at), tp, at)));
      });
      if (!given.length) continue;
      const bound = checker.getBaseConstraintOfType(tp);
      // MO-10l (2026-12-13): drafted as the key, and the callbacks it is given as work keyed by it. Both words only refuse
      // (KEY_MISSES_INPUT): a draft that is wrong here costs a false refusal, never a missed one
      field = "key " + (bound && bound !== tp && !(bound.flags & ts.TypeFlags.Unknown) ? checker.typeToString(bound) : "unknown");
      for (const q of given) keyed.add(q.name);
      notes.push(`${p.name} is passed to ${given.map(q => q.name).join(", ")}: drafted as the key that identifies the work ${given.length > 1 ? "they cache" : "it caches"} (\`${p.name}: key …\`, \`keyed\`, MO-10l) — if it does not, drop both words`);
    } else {
      if (input || optional || props.length > 40) continue;
      field = primitive(value) ?? (value.isUnionType() && value.getTypes().every(t => t.flags & ts.TypeFlags.StringLike) ? "string" : "unknown");
    }
    fields.push([p.name, `${p.name}${optional ? "?" : ""}: `, field]);
  }
  return functions ? "{ " + fields.map(([n, head, f]) => head + (keyed.has(n) && /^\(/.test(f) ? "keyed " + f : f)).join("; ") + " }" : "";
}

// One runtime calling convention must work for every TypeScript overload.
// Keep positions that change lowering or constrain a callback. The remaining
// arguments, type parameters and overload selection belong to TypeScript.
// A key field (MO-10l) is data, not a calling convention: overloads that differ only by one are drafted without them.
function overlayOf(ts, checker, sigs, at, notes = [], keys = true) {
  const found = [];
  const fieldNotes = keys ? found : null;
  const shapes = sigs.map(sig => {
    const params = sig.getParameters().map(p => {
      const name = paramName(p.name);
      const t = checker.getTypeOfSymbolAtLocation(p, at);
      if (signalOf(ts, checker, t)) return { name, marker: "signal " };
      const asyncCallback = isFn(checker, t) && promiseCallback(ts, checker, t);
      if (asyncCallback) return { name, marker: "", type: asyncCallback };
      const read = accessorOf(ts, checker, t);
      if (read) return { name, marker: "ref ", type: membersOf(ts, checker, read, at, true, false, fieldNotes) };
      if (isFn(checker, t)) {
        const calls = checker.getNonNullableType(t).getCallSignatures();
        const type = calls.length === 1 && !calls[0].getParameters().length && calls[0].getReturnType().flags & ts.TypeFlags.Void
          ? "() => void" : "(...args: any[]) => any";
        return { name, marker: "", type };
      }
      const obj = checker.getNonNullableType(t);
      const fields = ownObject(ts, obj, checker) ? membersOf(ts, checker, obj, at, true, false, fieldNotes) : "";
      if (fields) return { name, marker: "", type: fields };
      return { name, marker: "" };
    });
    while (params.length && !params.at(-1).marker && !params.at(-1).type) params.pop();
    const t = sig.getReturnType();
    let ret = "";
    const command = asyncCommand(ts, checker, t, at);
    if (command) ret = command;
    else if (isComponent(ts, checker, t) && !isElement(ts, checker, t)) ret = "Component";
    else if (accessorOf(ts, checker, t)) ret = "ref unknown";
    else if (checker.isTupleType(t)) ret = resultText(ts, checker, t, [], true, at);
    else if (promisedType(checker, t)) ret = promiseResult(ts, checker, t, at);
    else if (isDisposer(ts, t)) ret = "() => void";
    else if (isFn(checker, t)) ret = "(...args: never[]) => unknown";
    else ret = membersOf(ts, checker, t, at, false);
    return { params, ret };
  });
  const shape = shapes[0];
  if (shapes.some(x => x.ret !== shape.ret || x.params.length !== shape.params.length ||
    x.params.some((p, i) => p.marker !== shape.params[i].marker || p.type !== shape.params[i].type))) {
    return keys && found.length ? overlayOf(ts, checker, sigs, at, notes, false) : null;
  }
  notes.push(...new Set(found));
  const prefix = shape.params.map(p => p.marker + p.name + (p.type ? ": " + p.type : ""));
  return "(" + [...prefix, "..."].join(", ") + ")" + (shape.ret ? ": " + shape.ret : "");
}

/** The draft as rx-declare wrote it before drafts were scoped to an application (2026-12-14): the whole module, one
 *  `// TODO` per row and question, full signatures unless `overlay`. Kept byte for byte for tooling that compares drafts
 *  across versions (bench/harness.mjs measures hand-written words over it): `rx-declare --legacy`. */
function declareLegacy(ts, spec, from, options = {}, { overlay = false } = {}) {
  const { checker, imp, mod } = moduleOf(ts, spec, from, options, false);
  const out = [`// Drafted by rx-declare from ${spec}'s TypeScript types. Check every TODO, then delete it; rx-tsc checks the rest (TY-6).`];
  if (!spec.startsWith(".")) {                                                            // MO-8f: pinned to the version it was drafted from
    const pkg = spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0];
    const v = require("./versions.js").installed(pkg, from); if (v) out.push(`//@ for ${pkg} ^${v}`);
  }
  const contexts = [];
  const lines = [];
  for (const sym0 of checker.getExportsOfModule(mod)) {
    const sym = sym0.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(sym0) : sym0;
    const name = sym0.name;
    if (name === "default") { lines.push(`// TODO: the module's default export: import it by name in a JS helper (\`export { default as x } from …\`) and declare that`); continue; }
    if (sym.flags & (ts.SymbolFlags.TypeAlias | ts.SymbolFlags.Interface) && !(sym.flags & ts.SymbolFlags.Value)) {
      if (overlay) { lines.push(`export type ${name}`); continue; }
      const tp = sym.declarations?.[0]?.resolve()?.typeParameters ?? [];
      // a generic type's bounds name the library's own types, which the draft cannot see: declare it only if `.rx` names it
      lines.push(tp.length ? `// TODO ${name}: a generic type; declare it if your .rx names it (types are text to the checker)` : `export type ${name} = import(${JSON.stringify(spec)}).${name}`);
      continue;
    }
    if (!(sym.flags & ts.SymbolFlags.Value)) continue;
    const t = checker.getTypeOfSymbolAtLocation(sym, imp);
    if (sym.flags & ts.SymbolFlags.Class) {
      const inst = checker.getDeclaredTypeOfSymbol(sym);
      if (checker.getBaseTypes(inst)?.some(b => /\bError\b/.test(checker.typeToString(b)))) lines.push(`export error ${name}`);
      else lines.push(`// TODO: ${name} is a class: construct it in a JS helper and declare that fn`);
      continue;
    }
    if (/^Context</.test(checker.typeToString(t))) { contexts.push(name); continue; }
    const sigs = t.getCallSignatures();
    // a component's declaration: its props, those a .d.rx can name (an `aria-label` is passed as any undeclared prop is, MO-11b)
    const componentOf = (as, ct) => {
      const p = ct.getCallSignatures()[0].getParameters()[0];
      const pt = p ? checker.getTypeOfSymbolAtLocation(p, imp) : undefined;
      const props = pt ? checker.getNonNullableType(pt).getProperties().filter(q => /^[A-Za-z_$][\w$]*$/.test(q.name)).map(q => propText(ts, checker, q, imp)) : [];
      // MO-10g: a prop's function type is pure unless it says `handler`, whatever its name, so an event-like name is only
      // a suggestion here, never the word
      const events = [...new Set(props.map(x => /^(on[A-Z][\w$]*)\??\s*:\s*\(/.exec(x)?.[1]).filter(Boolean))];
      const row = `export component ${as}(props: { ${props.join("; ")} })`;
      return events.length ? `// TODO ${as}: ${events.join(", ")}: called later, outside any computation? mark ${events.length > 1 ? "each" : "it"} \`handler (…) => …\`, so a closure there may write sources (MO-10g)\n${row}` : row;
    };
    // MO-11q: a kit's compound parts on one object (`Dialog.Trigger`), the object a component itself or not
    const members = /^[A-Z]/.test(name) ? t.getProperties().filter(q => /^[A-Z]/.test(q.name)).map(q => [q.name, checker.getTypeOfSymbolAtLocation(q, imp)]).filter(([, mt]) => isComponent(ts, checker, mt)) : [];
    const memberLines = () => { for (const [m, mt] of members) lines.push(componentOf(`${name}.${m}`, mt)); };
    if (!sigs.length) {
      if (members.length) { memberLines(); continue; }
      if (overlay) { lines.push(`export const ${name}`); continue; }
      lines.push(`export const ${name}: typeof import(${JSON.stringify(spec)}).${name}`); continue;   // MO-8g: a value
    }
    if (/^[A-Z]/.test(name) && isComponent(ts, checker, t)) {
      if (/Provider$/.test(name)) lines.push(`// TODO ${name}: does it provide a context to its children? add provides(<context>) (MO-12c)`);
      lines.push(componentOf(name, t));
      if (members.length) { lines.push(`// TODO ${name}: its parts likely read a context it provides: add provides(<context>) to it and uses(<context>) to them (MO-12)`); memberLines(); }
      continue;
    }
    const keyNotes = [];
    const signature = overlay ? overlayOf(ts, checker, sigs, imp, keyNotes) : undefined;
    if (signature === null) {
      lines.push(`// TODO ${name}: these overloads need different reactive calling conventions. Give each convention a named JS wrapper.`);
      continue;
    }
    const sig = [...sigs].sort((a, b) => a.getParameters().length - b.getParameters().length)[0];   // the shortest overload: the common form
    const params = [...sig.getParameters()];
    const optional = p => { const d = p.valueDeclaration?.resolve(); return !!d && ts.isParameterDeclaration(d) && !!(d.questionToken || d.initializer || d.dotDotDotToken); };
    const isRest = p => !!p?.valueDeclaration?.resolve()?.dotDotDotToken;
    void optional;
    const generic = !!sig.getTypeParameters()?.length;   // MO-8d: what ranges over type parameters is loosened (TY-6 checks the rest)
    const ps = params.map(p => isRest(p) ? `...${paramName(p.name)}: any[]` : paramText(ts, checker, p, imp, generic));   // MO-8h: a rest parameter (`pipe(...items)`)
    const todos = [];
    if (!overlay && sigs.length > 1) todos.push("this draft shows the shortest overload. Use --overlay to check all calling conventions");
    // MO-10g: a function type is pure unless marked `handler`; one named like an event is likely called later — a
    // suggestion for a person, not a row (the name is a convention, not a fact)
    const events = [...ps.join("; ").matchAll(/(?:^|[\s{;,(])(on[A-Z][\w$]*)\??\s*:\s*\(/g)].map(m => m[1]);
    if (events.length) todos.push(`${[...new Set(events)].join(", ")}: called later, outside any computation? mark ${events.length > 1 ? "each" : "it"} \`handler (…) => …\`, so a closure there may write sources (MO-10g)`);
    const ret = resultText(ts, checker, sig.getReturnType(), todos, generic, imp);
    const primitive = /^(create|use)[A-Z]/.test(name);
    const config = /^define[A-Z]|[a-z]Options$/.test(name);   // a config helper (`defineRoute`, `queryOptions`): pure by convention
    if (/^use[A-Z]/.test(name)) todos.unshift("which context does this hook read? add uses(<context>) (MO-12b)");
    const factory = ret === "Component";
    if (factory) todos.unshift("does its component provide a context, or nest what it is given? add provides(<context>), nests(<kids> in <component>) (MO-12c, MO-11i)");
    // RFC 26: a name is a convention, not a fact, so it suggests `pure` (a TODO for a person) and never writes it: a draft
    // states only what the types show, and an unreviewed row stays io, the checker's cautious reading (R-io-4)
    if (primitive || factory || config) todos.push(`pure? its name is a ${factory ? "factory's" : config ? "config helper's" : "primitive's"} (${factory ? "it hands back a Component" : config ? "define…/…Options" : "create…/use…"}): if calling it writes nothing but its own state, write \`pure fn\` (MO-8a)`);
    // MO-10i (2026-11-22): a fn that answers nothing and takes an array or a record can only act by changing what it is
    // given (or the world): whether it does is not in its type, so it is asked
    if (sig.getReturnType().flags & ts.TypeFlags.Void) {
      const mutable = params.filter(p => { const pt = checker.getNonNullableType(checker.getTypeOfSymbolAtLocation(p, imp)); return !isFn(checker, pt) && !accessorOf(ts, checker, pt) && !!(pt.flags & (ts.TypeFlags.Object | ts.TypeFlags.TypeParameter)) && !/^(readonly |Readonly(Array)?<)/.test(checker.typeToString(pt)); });
      if (mutable.length) todos.push(`does it change ${mutable.map(p => `\`${p.name}\``).join(" or ")} in place? mark that parameter \`draft ${mutable[0].name}\`, and a store's draft is given to it as it is (MO-10i)`);
    }
    if (signature) for (const n of new Set(keyNotes)) todos.push(n);
    for (const t of todos) lines.push(`// TODO ${name}: ${t}`);   // on lines of their own: a declaration's line is read to its end
    const body = overlay ? signature : `(${ps.join(", ")}): ${ret}`;
    lines.push(`export fn ${name}${body}${primitive && !/\bref\b/.test(body) && !factory ? " instantiates" : ""}`);
  }
  if (contexts.length) out.push(`// TODO: the module's contexts (${contexts.join(", ")}): name each with \`export context <name>\` and add uses(<name>) to the hooks that read it (MO-12)`);
  return [...out, ...lines].join("\n") + "\n";
}

// Drafting and invalidation resolve exactly the same import.
function importProgram(ts, spec, from, options) {
  const entry = path.resolve(from, "__rx_declare__.ts");
  const code = `import * as __m from ${JSON.stringify(spec)};\nexport { __m };\n`;
  const compilerOptions = { strict: true, skipLibCheck: true, noEmit: true, types: [],
    moduleResolution: ts.ModuleResolutionKind.Bundler, module: ts.ModuleKind.ESNext,
    target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.Preserve, jsxImportSource: "@solidjs/web", ...options };
  const snapshot = ts.api.createSnapshot({ fileSystem: ts.createFileSystemLayer([[entry, code]]),
    createPrograms: [{ rootFiles: [entry], compilerOptions }] });
  ts.draftSnapshots?.push(snapshot);
  const program = snapshot.operation.createdPrograms[0];
  return { snapshot, program, entry, imp: program.getSourceFile(entry).statements[0] };
}

function moduleOf(ts, spec, from, options, inferJs = true) {
  const { program, imp } = importProgram(ts, spec, from, options);
  const checker = program.project.checker;
  const mod = checker.getSymbolAtLocation(imp.moduleSpecifier);
  if (!mod && inferJs && spec.startsWith(".") && !options.allowJs)
    return { ...moduleOf(ts, spec, from, { ...options, allowJs: true, checkJs: false, maxNodeModuleJsDepth: 0 }), fromJs: true };
  if (!mod) throw new Error(`${spec}: no TypeScript types found from ${from}`);
  return { checker, imp, mod };
}

/** A context read the code does not guard: a decision when the app can provide the context (it is exported) and it has
 *  no value without one; a note when it has a default; nothing when the app cannot provide it anyway. */
function unguarded(r, name, todos, entry) {
  if (!r.exported) return;
  if (r.hasDefault) entry.notes.push(`${name}: evidence: ${short(r.why)}: it has a value without a provider, so no uses(${r.ctx})`);
  else todos.push(`evidence: ${short(r.why)}: nothing checks for a provider; add uses(${r.ctx}) if it fails without one (MO-12b)`);
}
/** An evidence chain, readable on one line: its first and last steps (the file and line of each stay). */
const short = why => { const parts = String(why).split(" → "); return parts.length <= 3 ? why : `${parts[0]} → … → ${parts.at(-1)}`; };
const plural = (n, one, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const list = (xs, max = 8) => xs.length <= max ? xs.join(", ") : `${xs.slice(0, max).join(", ")} and ${xs.length - max} more`;
const CONTEXT_Q = "which context does this hook read? add uses(<context>) (MO-12b)";
const STORE_Q = "is the result a store with fields that wait or throw when read? mark them `pending fails(<classes>)` (MO-10f)";
const REJECT_Q = "what does its promise reject with? add rejects(<classes>) (default Error)";

/** @returns {string} the draft `.d.rx` for `spec`, imported from `from` (a directory).
 *  `only`: the application's scope (src/usage.js `scopeOf`): the names it imports, value and type; rows for those, the
 *  types and contexts those rows name, and a compound object's parts. Null drafts every export.
 *  `overlay`: rows that keep TypeScript's signatures (`...`), a row whose overloads disagree on a reactive calling
 *  convention drafted from its shortest overload instead (a TODO says so). `evidence`: what reading the package's
 *  implementation showed (src/evidence.js), applied only where it makes a row stricter; the rest is shown beside the
 *  decision it bears on. `legacy`: the previous format (`declareLegacy`). */
/** The question a fn's undecided io asks (see `declare`). */
const READ_Q = "io by default. Keep `fn` for commands. Use `pure fn` only for a reviewed, repeatable read with no side effects.";
const IO_Q = READ_Q + " For a new client or store on each call, add `instantiates`.";
function declare(ts, spec, from, options = {}, { overlay = false, only = null, legacy = false, evidence = null } = {}) {
  if (legacy) return declareLegacy(ts, spec, from, options, { overlay });
  const { checker, imp, mod, fromJs } = moduleOf(ts, spec, from, options);
  // an overlay row (`...`) takes its signature from the module's TypeScript declarations (MO-8m, TY-6f); a JS module
  // with none (its types inferred from its source) has nothing to take it from, and the program that imports it would
  // read it untyped (TS7016): its rows are full signatures, which also stand in as its types (TY-4b)
  if (fromJs) overlay = false;
  const head = [];
  const pkg = spec.startsWith(".") ? null : spec.startsWith("@") ? spec.split("/").slice(0, 2).join("/") : spec.split("/")[0];
  const version = pkg && require("./versions.js").installed(pkg, from);
  const entries = [];   // { name, kind, rows: [], todos: [{ q, id }], notes: [], refs }
  const contexts = [];
  const exportNames = new Set();
  // the declared call signature a value has: two exports with the same one (`Root` and `Dialog`, `Trigger` and
  // `Dialog.Trigger`) are one function to TypeScript, so a question about one is the same question about the other
  const sigIds = new Map();
  const idOf = t => { const d = t && checker.getNonNullableType(t).getCallSignatures()[0]?.declaration; if (!d) return null; if (!sigIds.has(d)) sigIds.set(d, sigIds.size + 1); return sigIds.get(d); };
  const want = name => !only || only.names.has(name) || only.types.has(name);
  const ev = name => evidence?.forExport?.(name) ?? null;
  const usedContexts = new Map();   // context name → why a row names it
  const pending = [];   // provision evidence, kept once the rows that read each context are known

  for (const sym0 of checker.getExportsOfModule(mod)) {
    const sym = sym0.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(sym0) : sym0;
    const name = sym0.name;
    exportNames.add(name);
    const entry = { name, kind: "value", rows: [], todos: [], notes: [], selected: want(name) };
    const todo = (q, id = null) => entry.todos.push({ q, id });
    entries.push(entry);
    if (name === "default") { entry.kind = "note"; todo("the module's default export: import it by name in a JS helper (`export { default as x } from …`) and declare that"); continue; }
    if (sym.flags & (ts.SymbolFlags.TypeAlias | ts.SymbolFlags.Interface) && !(sym.flags & ts.SymbolFlags.Value)) {
      entry.kind = "type";
      if (overlay) { entry.rows.push(`export type ${name}`); continue; }
      const tp = sym.declarations?.[0]?.resolve()?.typeParameters ?? [];
      // a generic type's bounds name the library's own types: the bare row (MO-8m) takes it from the TypeScript module
      // as it is, so an `.rx` that names it imports it (finding 7: Kobalte's SelectRootItemComponentProps was NOT_EXPORTED)
      if (tp.length) entry.rows.push(`export type ${name}`);
      else entry.rows.push(`export type ${name} = import(${JSON.stringify(spec)}).${name}`);
      continue;
    }
    if (!(sym.flags & ts.SymbolFlags.Value)) { entries.pop(); continue; }
    const t = checker.getTypeOfSymbolAtLocation(sym, imp);
    if (sym.flags & ts.SymbolFlags.Class) {
      const inst = checker.getDeclaredTypeOfSymbol(sym);
      if (checker.getBaseTypes(inst)?.some(b => /\bError\b/.test(checker.typeToString(b)))) { entry.kind = "error"; entry.rows.push(`export error ${name}`); }
      else todo(`${name} is a class: construct it in a JS helper and declare that fn`);
      continue;
    }
    if (/^Context</.test(checker.typeToString(t))) { contexts.push(name); entry.kind = "context"; continue; }
    const sigs = t.getCallSignatures();
    const found = ev(name);
    // a component's row: its props, those a .d.rx can name (an `aria-label` is passed as any undeclared prop is, MO-11b)
    const componentOf = (as, ct, summary, sink) => {
      const p = ct.getCallSignatures()[0].getParameters()[0];
      const pt = p ? checker.getTypeOfSymbolAtLocation(p, imp) : undefined;
      const props = pt ? checker.getNonNullableType(pt).getProperties().filter(q => /^[A-Za-z_$][\w$]*$/.test(q.name)).map(q => propText(ts, checker, q, imp)) : [];
      const id = idOf(ct);
      const callbacks = props.map(x => /^([\w$]+)\??\s*:\s*\(/.exec(x)?.[1]).filter(Boolean);
      const qs = [];
      let row = `export component ${as}(props: { ${props.join("; ")} })`;
      const words = [];
      // MO-10g: a prop's function type is pure unless it says `handler`. What the implementation shows decides nothing
      // here (handler lets a closure write sources: a wrong one is a missed error), so it goes beside the question
      const later = [], during = [], open = [];
      for (const cb of callbacks) {
        const c = summary?.timing ? summary.timing(0, cb) : null;
        if (c?.verdict === "later") later.push(`${cb} (${short(c.why)})`);
        else if (c?.verdict === "during") during.push(`${cb} (${short(c.why)})`);
        else if (/^on[A-Z]/.test(cb)) open.push(cb);
      }
      if (later.length) qs.push(`evidence: ${later.join("; ")}: called later, outside any computation. Mark ${later.length > 1 ? "each" : "it"} \`handler (…) => …\` once you have read that, so a closure there may write sources (MO-10g)`);
      if (during.length) entry.notes.push(`${as}: evidence: ${during.join("; ")}: called while it computes, so it stays pure (no \`handler\`)`);
      if (open.length) qs.push(`${open.join(", ")}: called later, outside any computation? mark ${open.length > 1 ? "each" : "it"} \`handler (…) => …\`, so a closure there may write sources (MO-10g; the name only suggests it${summary ? ", and the implementation did not show where it is called" : ""})`);
      for (const r of summary?.reads ?? []) if (r.strict) { words.push(`uses(${r.ctx})`); usedContexts.set(r.ctx, `${as} reads it`); entry.notes.push(`${as}: evidence: ${short(r.why)}`); }
      if (words.length && summary.opaque) entry.notes.push(`${as}: it also calls ${plural(summary.opaque, "function")} the evidence pass could not follow: a context read there would not show here`);
      for (const r of summary?.reads ?? []) if (!r.strict) unguarded(r, as, qs, entry);
      // decided once every row is drafted: a context nothing the app imports reads, and the app cannot name, is the
      // package's own plumbing (a layer provided to its own parts), no decision of the app's
      for (const pr of summary?.provides ?? []) pending.push({ as, pr, add: q => sink(q, id) });
      // MO-11t: a controlled pair by its names (`open`, `defaultOpen`, `onOpenChange` or `onChange`) is a convention, not a
      // fact: the draft asks, and never writes `controls(…)` (a wrong one would refuse valid code)
      const names = new Set(props.map(x => /^([\w$]+)/.exec(x)?.[1]).filter(Boolean));
      const pairs = [...names].filter(n => /^default[A-Z]/.test(n)).map(d => { const v = d[7].toLowerCase() + d.slice(8); const by = [`on${d.slice(7)}Change`, "onChange"].find(c => names.has(c)); return names.has(v) && by ? `${v} by ${by} default ${d}` : null; }).filter(Boolean);
      if (pairs.length) qs.push(`${pairs.map(x => `\`${x.split(" ")[0]}\``).join(", ")}: controlled, with a default read once? if the component keeps the value itself unless it is given, add controls(${pairs.join(", ")}) (MO-11t): giving the value without its callback, or a changing default, is then refused`);
      if (words.length) row += " " + [...new Set(words)].join(" ");
      return { row, qs, id };
    };
    // MO-11q: a kit's compound parts on one object (`Dialog.Trigger`), the object a component itself or not
    const members = /^[A-Z]/.test(name) ? t.getProperties().filter(q => /^[A-Z]/.test(q.name)).map(q => [q.name, checker.getTypeOfSymbolAtLocation(q, imp)]).filter(([, mt]) => isComponent(ts, checker, mt)) : [];
    const memberEntries = () => {
      for (const [m, mt] of members) {
        const part = { name: `${name}.${m}`, kind: "component", rows: [], todos: [], notes: [], selected: entry.selected, part: name };
        const c = componentOf(part.name, mt, found?.members?.get(m) ?? null, (q, id) => part.todos.push({ q, id }));
        part.rows.push(c.row);
        part.todos.unshift(...c.qs.map(q => ({ q, id: c.id })));
        entries.push(part);
      }
    };
    if (!sigs.length) {
      if (members.length) { entries.pop(); memberEntries(); continue; }
      entry.rows.push(overlay ? `export const ${name}` : `export const ${name}: typeof import(${JSON.stringify(spec)}).${name}`); continue;   // MO-8g: a value
    }
    if (/^[A-Z]/.test(name) && isComponent(ts, checker, t)) {
      entry.kind = "component";
      const c = componentOf(name, t, found, todo);
      if (/Provider$/.test(name) && !found?.provides?.length) todo(`does it provide a context to its children? add provides(<context>) (MO-12c)`, c.id);
      for (const q of c.qs) todo(q, c.id);
      entry.rows.push(c.row);
      if (members.length && !found?.provides?.length) todo(`its parts likely read a context it provides: add provides(<context>) to it and uses(<context>) to them (MO-12)`, c.id);
      memberEntries();
      continue;
    }
    entry.kind = "fn";
    const id = idOf(t);
    const keyNotes = [];
    const signature = overlay ? overlayOf(ts, checker, sigs, imp, keyNotes) : undefined;
    // no row: one row would give every overload one calling convention, and a wrong `ref` changes what is passed. An
    // import of it fails (NOT_EXPORTED) until a person writes the wrappers
    if (signature === null) { todo("these overloads need different reactive calling conventions. Give each convention a named JS wrapper.", idOf(t)); continue; }
    const sig = [...sigs].sort((a, b) => a.getParameters().length - b.getParameters().length)[0];   // the shortest overload: the common form
    const params = [...sig.getParameters()];
    const isRest = p => !!p?.valueDeclaration?.resolve()?.dotDotDotToken;
    const generic = !!sig.getTypeParameters()?.length;   // MO-8d: what ranges over type parameters is loosened (TY-6 checks the rest)
    const ps = params.map(p => isRest(p) ? `...${paramName(p.name)}: any[]` : paramText(ts, checker, p, imp, generic));   // MO-8h: a rest parameter (`pipe(...items)`)
    const todos = [];
    if (!overlay && sigs.length > 1) todos.push("this draft shows the shortest overload. Use the overlay (the default; `--no-overlay` asked for this) to check all calling conventions");
    const events = [...ps.join("; ").matchAll(/(?:^|[\s{;,(])(on[A-Z][\w$]*)\??\s*:\s*\(/g)].map(m => m[1]);
    // where each function-typed parameter, or field of a record parameter, is called (the implementation's evidence)
    const timed = new Map();
    if (found?.timing) params.forEach((p, i) => {
      const pt = checker.getNonNullableType(checker.getTypeOfSymbolAtLocation(p, imp));
      if (isFn(checker, pt)) timed.set(p.name, found.timing(i, null));
      else if (ownObject(ts, pt, checker)) for (const q of pt.getProperties()) if (isFn(checker, checker.getTypeOfSymbolAtLocation(q, imp))) timed.set(`${p.name}.${q.name}`, found.timing(i, q.name));
    });
    const later = [...timed].filter(([, c]) => c.verdict === "later").map(([n, c]) => `${n} (${short(c.why)})`);
    const during = [...timed].filter(([, c]) => c.verdict === "during").map(([n, c]) => `${n} (${short(c.why)})`);
    const shown = new Set([...timed].filter(([, c]) => c.verdict !== "unknown").map(([n]) => n.split(".").pop()));
    const openEvents = [...new Set(events)].filter(e => !shown.has(e));
    if (later.length) todos.push(`evidence: ${later.join("; ")}: called later, outside any computation. Mark ${later.length > 1 ? "each" : "it"} \`handler (…) => …\` once you have read that, so a closure there may write sources (MO-10g)`);
    if (during.length) entry.notes.push(`${name}: evidence: ${during.join("; ")}: called while it computes, so it stays pure (no \`handler\`)`);
    if (openEvents.length) todos.push(`${openEvents.join(", ")}: called later, outside any computation? mark ${openEvents.length > 1 ? "each" : "it"} \`handler (…) => …\`, so a closure there may write sources (MO-10g; the name only suggests it)`);
    const ret = resultText(ts, checker, sig.getReturnType(), todos, generic, imp);
    const primitive = /^(create|use)[A-Z]/.test(name);
    const config = /^define[A-Z]|[a-z]Options$/.test(name);
    const promised = promisedType(checker, sig.getReturnType());
    const words = [];
    const strict = (found?.reads ?? []).filter(r => r.strict);
    for (const r of strict) { words.push(`uses(${r.ctx})`); usedContexts.set(r.ctx, `${name} reads it`); entry.notes.push(`${name}: evidence: ${short(r.why)}`); }
    if (strict.length && found.opaque) entry.notes.push(`${name}: it also calls ${plural(found.opaque, "function")} the evidence pass could not follow: a context read there would not show here`);
    for (const r of (found?.reads ?? []).filter(r => !r.strict)) unguarded(r, name, todos, entry);
    if (/^use[A-Z]/.test(name) && !found?.reads?.length) todos.unshift(found ? `${CONTEXT_Q}; the implementation shows no context read${found.opaque ? ` (it calls ${plural(found.opaque, "function")} it could not follow)` : ""}` : CONTEXT_Q);
    const factory = ret === "Component" || /\): Component$/.test(signature ?? "");
    if (factory) todos.unshift("does its component provide a context, or nest what it is given? add provides(<context>), nests(<kids> in <component>) (MO-12c, MO-11i)");
    if (!promised && (primitive || factory || config)) todos.push(`pure? its name is a ${factory ? "factory's" : config ? "config helper's" : "primitive's"} (${factory ? "it hands back a Component" : config ? "define…/…Options" : "create…/use…"}): if calling it writes nothing but its own state, write \`pure fn\` (MO-8a)`);
    if (sig.getReturnType().flags & ts.TypeFlags.Void) {
      const mutable = params.filter(p => { const pt = checker.getNonNullableType(checker.getTypeOfSymbolAtLocation(p, imp)); return !isFn(checker, pt) && !accessorOf(ts, checker, pt) && !!(pt.flags & (ts.TypeFlags.Object | ts.TypeFlags.TypeParameter)) && !/^(readonly |Readonly(Array)?<)/.test(checker.typeToString(pt)); });
      if (mutable.length) todos.push(`does it change ${mutable.map(p => `\`${p.name}\``).join(" or ")} in place? mark that parameter \`draft ${mutable[0].name}\`, and a store's draft is given to it as it is (MO-10i)`);
    }
    if (signature) for (const n of new Set(keyNotes)) todos.push(n);
    // what the implementation shows about a promise or a throw: beside the question, never in the row (rejects(…)
    // narrows what a caller must handle: a class the evidence missed would go unhandled)
    const at = todos.findIndex(q => q === REJECT_Q);
    if (found?.async || found?.throws?.length) {
      const thrown = [...new Set((found.throws ?? []).map(x => x.cls))];
      const text = `evidence: ${found.async ? `async (${found.async})` : "not async"}${thrown.length ? `; throws ${list(thrown)} (${list(found.throws.map(x => x.at), 3)})` : "; throws nothing it could see"}${found.opaque ? `, and calls ${plural(found.opaque, "function")} it could not follow, which may throw anything` : ""}`;
      if (at >= 0) todos[at] = `${REJECT_Q}; ${text}`;
      else if (thrown.length) entry.notes.push(`${name}: ${text}`);
    }
    const setup = found?.setup ?? [];
    const body = signature ?? `(${ps.join(", ")}): ${ret}`;
    // a name is a convention: `createIssue(…): Promise<Issue>` asks a server, it makes no state of its own, so a
    // promise answer is never drafted `instantiates` by name (the bench's tracker: INSTANTIATION_NOT_BOUND on an awaited call)
    let inst = primitive && !promised && !/\bref\b/.test(body) && !factory;
    if (!inst && !/\bref\b/.test(body) && !factory && setup.length) { inst = true; entry.notes.push(`${name}: evidence: instantiates: it creates ${list([...new Set(setup.map(s => s.what))], 4)} when called (${setup[0].at})`); }
    // Two exports can share a type and still have opposite effects (read vs save).
    // Ask about each one. Rejection classes remain a separate decision.
    const answer = promised ?? sig.getReturnType();
    const answers = !(answer.flags & (ts.TypeFlags.Void | ts.TypeFlags.Undefined | ts.TypeFlags.Never));
    if (!inst && !words.length && answers && !factory && !todos.some(q => q.startsWith("pure?")))
      todo(promised ? READ_Q : IO_Q);
    for (const q of todos) todo(q, id);
    entry.rows.push(`export fn ${name}${body}${words.length ? " " + [...new Set(words)].join(" ") : inst ? " instantiates" : ""}`);
  }

  const readCtx = new Set(entries.filter(e => e.selected).flatMap(e => e.rows.flatMap(r => [...r.matchAll(/\buses\((\w+)\)/g)].map(m => m[1]))));
  for (const { as, pr, add } of pending) {
    if (!readCtx.has(pr.ctx) && !pr.exported) continue;
    add(pr.inside
      ? `evidence: ${short(pr.why)}: if what your app gives it (a router, routes) is rendered there, add provides(${pr.ctx}) once confirmed (MO-12c)`
      : `evidence: ${short(pr.why)}: add provides(${pr.ctx}) once confirmed (\`rx-declare --run\` confirms it by running a hook under it) (MO-12c)`);
    usedContexts.set(pr.ctx, `${as} provides it`);
  }
  // the scope: what the app imports, and what those rows need
  const selected = entries.filter(e => e.selected);
  const text = selected.flatMap(e => e.rows).join("\n");
  for (const e of entries) if (!e.selected && e.kind === "type" && new RegExp(`\\b${e.name}\\b`).test(text)) { e.selected = true; e.why = "named by a row"; }
  // an error class the evidence shows a selected row throwing: what its rejects(…) would name
  const asked = selected.flatMap(e => e.todos.map(t => t.q)).join("\n");
  for (const e of entries) if (!e.selected && e.kind === "error" && new RegExp(`\\bthrows [^;)]*\\b${e.name}\\b`).test(asked)) { e.selected = true; e.why = "thrown by a row"; }
  const ctxQuestion = selected.some(e => e.todos.some(t => /uses\(<context>\)|provides\(<context>\)/.test(t.q)));
  const missing = only ? [...only.names, ...only.types].filter(n => !exportNames.has(n)) : [];
  const shown = entries.filter(e => e.selected);
  // decisions: one per question and declared signature; the rows that share it are named on its line
  const decisions = new Map();
  for (const e of shown) for (const t of e.todos) {
    const key = t.id == null ? `${e.name}\0${t.q}` : `${t.id}\0${t.q}`;
    const d = decisions.get(key) ?? { rows: [], q: t.q };
    if (!d.rows.includes(e.name)) d.rows.push(e.name);
    decisions.set(key, d);
    t.key = key;
  }
  const valueCount = entries.filter(e => e.kind !== "type" && e.kind !== "note" && !e.part).length;
  const chosen = shown.filter(e => e.kind !== "type" && !e.part && e.kind !== "note" && !e.why);   // what the app asked for (not what a row pulled in)
  const out = [];
  out.push(only
    ? `// Drafted by rx-declare from ${spec}'s TypeScript types for what this app imports: ${list(chosen.map(e => e.name)) || "no values"} (${chosen.length} of ${valueCount} value exports${only.sites?.length ? `; ${list(only.sites.map(s => path.relative(from, s) || s), 3)}` : ""}). \`--all\` drafts every export.`
    : `// Drafted by rx-declare from ${spec}'s TypeScript types: every export.`);
  const openDecisions = decisions.size + (ctxQuestion && contexts.length ? 1 : 0);
  out.push(`// ${plural(openDecisions, "open decision")}, each a \`// TODO\` line naming the rows it covers; delete it once decided. rx-tsc checks the rest (TY-6).`);
  if (evidence) out.push(`// Evidence lines say what reading ${spec}'s installed code (not running it) showed${evidence.files ? `, ${plural(evidence.files, "file")} read` : ""}; a row carries only what makes it stricter (uses, instantiates).`);
  if (pkg && version) out.push(`//@ for ${pkg} ^${version}`);
  // every name the app asked for (a missing one included: the draft has answered it) and every type a row pulled in
  out.push(`//@ covers ${only ? [...new Set([...only.names, ...only.types, ...shown.filter(e => e.kind === "type").map(e => e.name)])].sort().join(" ") || "-" : "*"}`);
  if (missing.length) out.push(`// NOT IN ${spec}: ${missing.join(", ")}: imported by the app, not exported by the module's types (the import fails as it would in TypeScript)`);
  if (ctxQuestion && contexts.length) out.push(`// TODO: the module's contexts (${contexts.join(", ")}): name each with \`export context <name>\` and add uses(<name>) to the hooks that read it (MO-12)`);
  // the contexts the shown rows name, or a shown decision asks about (one a left-out row reads is not this app's)
  const named = [...shown.flatMap(e => e.rows), ...shown.flatMap(e => e.todos.map(t => t.q))].join("\n");
  for (const [c, why] of usedContexts) {
    if (!new RegExp(`\\b(uses|provides)\\(${c}\\)`).test(named)) continue;
    const info = evidence?.contexts?.get(c);
    out.push(`export context ${c}   // evidence: ${info?.why ?? why}`);
  }
  const printed = new Set();
  for (const e of shown) {
    for (const n of e.notes) out.push(`// ${n}`);
    for (const t of e.todos) {
      const d = decisions.get(t.key);
      if (printed.has(t.key)) { out.push(`// (the TODO on ${d.rows[0]} above decides this row too: one declared signature)`); continue; }
      printed.add(t.key);
      out.push(`// TODO ${d.rows.join(", ")}: ${t.q}`);
    }
    out.push(...e.rows);
  }
  return out.join("\n") + "\n";
}

/** How few arguments each exported function takes (its overloads' least), for the run pass: an overlay row (`...`)
 *  does not say. */
function arities(ts, spec, from, options = {}) {
  const { checker, imp, mod } = moduleOf(ts, spec, from, options);
  const out = new Map();
  for (const sym0 of checker.getExportsOfModule(mod)) {
    const sym = sym0.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(sym0) : sym0;
    if (!(sym.flags & ts.SymbolFlags.Value)) continue;
    const sigs = checker.getTypeOfSymbolAtLocation(sym, imp).getCallSignatures();
    if (sigs.length) out.set(sym0.name, Math.min(...sigs.map(x => minArgs(x))));
  }
  return out;
}

/** Count what a draft leaves to a person: `todo` lines, distinct `decisions` (a TODO line, plus the module-level
 *  contexts question), `rows`, `evidence` lines, and rows a run settled. */
function draftStats(text) {
  const lines = text.split("\n");
  const todo = lines.filter(l => /^\/\/ TODO\b/.test(l)).length;
  return {
    lines: lines.filter(Boolean).length,
    rows: lines.filter(l => /^export\b/.test(l)).length,
    todo,
    // TODO lines that carry what the code showed (the reviewer confirms, rather than finds out)
    todoWithEvidence: lines.filter(l => /^\/\/ TODO\b.*\bevidence:/.test(l)).length,
    // evidence lines that are not decisions: settled in the safe direction, or notes
    evidenceNotes: lines.filter(l => /^\/\/ [\w.]+: evidence:/.test(l) || /^export context \w+ +\/\/ evidence:/.test(l)).length,
    uses: lines.filter(l => /^export\b.*\buses\(/.test(l)).length,
    provides: lines.filter(l => /^export\b.*\bprovides\(/.test(l)).length,
  };
}

// Keep every remote declaration and type handle within its SDK session.
function session(fn) {
  return (ts, ...args) => {
    const api = new ts.API();
    try { return fn({ ...ts, api }, ...args); }
    finally { api.close(); }
  };
}

/** One SDK process per batch. A declaration can try more than one program.
 *  Dispose every snapshot before moving to the next package, even on failure. */
function draftSession(ts) {
  const api = new ts.API();
  const draftSnapshots = [];
  const sdk = { ...ts, api, draftSnapshots };
  return {
    declare(...args) {
      try { return declare(sdk, ...args); }
      finally { while (draftSnapshots.length) draftSnapshots.pop().dispose(); }
    },
    close() { api.close(); },
  };
}
module.exports = { importProgram, draftSession, declare: session(declare), declareLegacy: session(declareLegacy), draftStats, arities: session(arities), isDisposer };
