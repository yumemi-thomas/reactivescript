// rx-declare's evidence pass: what a package's installed JavaScript shows about the contracts its types cannot say, read
// with TypeScript's parser and never run. For each export it follows the code (the package's own modules, other installed
// packages it imports, bounded) and records, each with the file and line that shows it:
//   - context reads: a call of Solid's `useContext(C)`, on the export's synchronous path or a callee's, where `C` is a
//     value made by Solid's `createContext`; what happens without a provider (a throw or a warning guarding the read,
//     or a default value);
//   - context provision: rendering `C` (or `C.Provider`) with a value around the component's children;
//   - reactive setup: Solid primitives it creates when called (`createSignal`, `createMemo`, `onCleanup`, …), and a fresh
//     instance it constructs and answers (`return new Client(…)`);
//   - callbacks: where a function-typed prop or parameter is called: from a DOM event listener, a timer, a promise
//     continuation or an effect's callback (later, outside any computation), or while the export or a computation runs;
//   - async and failure: `async`, and the classes thrown on its synchronous path.
// Only what Solid's own API means is known by name (it is imported from `solid-js`/`@solidjs/web`, and resolved as an
// import, so a local function of the same name is not it). A library's function names say nothing here: `useX` is
// followed like any other call. What it cannot follow (a call of a value it cannot resolve, a dynamic property) is counted,
// and a conclusion it bears on says so. Evidence makes no row less strict: rx-declare writes `uses(…)` and `instantiates`
// from it (they only refuse more), and shows the rest (handler, provides, rejects) beside the decision it bears on.
const fs = require("node:fs");
const path = require("node:path");

const SOLID = /^(solid-js|@solidjs\/web|@solidjs\/web\/.*|solid-js\/(web|store|universal))$/;
// Solid primitives that create owned reactive state when called (a call needs an owner and runs once per instance)
const SETUP = new Set(["createSignal", "createMemo", "createEffect", "createRenderEffect", "createComputed", "createStore", "createProjection", "createOptimistic", "createOptimisticStore", "createAsync", "createResource", "createReaction", "createSelector", "createDeferred", "createRoot", "onCleanup", "onSettled", "onMount", "mapArray", "indexArray", "repeat", "createTrackedEffect", "createUniqueId"]);
// a computation's function: called while Solid computes (tracked), the first argument of these
const COMPUTE = new Set(["createMemo", "createEffect", "createRenderEffect", "createComputed", "createProjection", "createOptimistic", "createOptimisticStore", "createAsync", "createTrackedEffect", "createSelector", "createDeferred", "mapArray", "indexArray", "repeat"]);
// run now, on this call's stack
const SYNC = new Set(["untrack", "runWithOwner", "batch", "flush", "startTransition"]);
// globals that call a function later
const LATER_GLOBALS = new Set(["setTimeout", "setInterval", "queueMicrotask", "requestAnimationFrame", "requestIdleCallback"]);
const ARRAY_SYNC = new Set(["map", "forEach", "filter", "find", "findIndex", "some", "every", "reduce", "reduceRight", "flatMap", "sort", "findLast", "findLastIndex"]);
// builtins whose calls are not a library's unknown code (they may throw a TypeError, as any property read may)
const BUILTIN = new Set(["Object", "Array", "Math", "JSON", "Number", "String", "Boolean", "Symbol", "Reflect", "Promise", "Date", "console", "Error", "TypeError", "RangeError", "Map", "Set", "WeakMap", "WeakSet", "parseInt", "parseFloat", "isNaN", "encodeURIComponent", "decodeURIComponent", "encodeURI", "decodeURI", "structuredClone"]);
const ERRORS = new Set(["Error", "TypeError", "RangeError", "SyntaxError", "ReferenceError", "EvalError", "URIError", "AggregateError", "DOMException"]);
const LIMITS = { files: 600, depth: 7 };

function analyze(spec, from, ts = require("./native.js").backend(), opts = {}) {
  const K = ts.SyntaxKind;
  const entry = implementationOf(spec, from);
  if (!entry) throw new Error(`${spec}: no JavaScript implementation resolves from ${from}`);
  const files = new Map();   // file → module record
  const notes = [];
  let capped = false;

  // ---- modules -------------------------------------------------------------------------------------------------
  function load(file) {
    if (files.has(file)) return files.get(file);
    if (files.size >= (opts.maxFiles ?? LIMITS.files)) { capped = true; return null; }
    let text; try { text = fs.readFileSync(file, "utf8"); } catch { files.set(file, null); return null; }
    const kind = /\.tsx$/.test(file) ? ts.ScriptKind.TSX : /\.ts$|\.mts$|\.cts$/.test(file) ? ts.ScriptKind.TS : /\.jsx$/.test(file) ? ts.ScriptKind.JSX : ts.ScriptKind.JS;
    const sf = require("./native.js").parse(file, text, kind);
    const rec = { file, sf, imports: new Map(), locals: new Map(), exports: new Map(), stars: [], cjs: false };
    files.set(file, rec);
    for (const st of sf.statements) {
      if (ts.isImportDeclaration(st) && ts.isStringLiteral(st.moduleSpecifier) && st.importClause && !st.importClause.isTypeOnly) {
        const src = st.moduleSpecifier.text;
        const c = st.importClause;
        if (c.name) rec.imports.set(c.name.text, { src, name: "default" });
        const nb = c.namedBindings;
        if (nb && ts.isNamespaceImport(nb)) rec.imports.set(nb.name.text, { src, name: "*" });
        if (nb && ts.isNamedImports(nb)) for (const el of nb.elements) rec.imports.set(el.name.text, { src, name: (el.propertyName ?? el.name).text });
      } else if (ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st)) {
        if (st.name) rec.locals.set(st.name.text, st);
        if (has(st, K.ExportKeyword)) rec.exports.set(has(st, K.DefaultKeyword) ? "default" : st.name?.text, { local: st.name?.text, node: st });
      } else if (ts.isVariableStatement(st)) {
        for (const d of st.declarationList.declarations) {
          for (const n of bindingNames(d.name)) rec.locals.set(n, d);
          if (has(st, K.ExportKeyword) && ts.isIdentifier(d.name)) rec.exports.set(d.name.text, { local: d.name.text });
        }
      } else if (ts.isExportDeclaration(st) && !st.isTypeOnly) {
        const src = st.moduleSpecifier && ts.isStringLiteral(st.moduleSpecifier) ? st.moduleSpecifier.text : null;
        if (!st.exportClause) { if (src) rec.stars.push(src); continue; }
        if (ts.isNamespaceExport(st.exportClause)) { rec.exports.set(st.exportClause.name.text, { src, name: "*" }); continue; }
        for (const el of st.exportClause.elements) {
          const local = (el.propertyName ?? el.name).text;
          rec.exports.set(el.name.text, src ? { src, name: local } : { local });
        }
      } else if (ts.isExportAssignment(st)) {
        rec.exports.set("default", { expr: st.expression });
      } else if (ts.isExpressionStatement(st) && /\b(module\.exports|exports\.)/.test(st.getText(sf))) rec.cjs = true;
    }
    return rec;
  }
  function has(node, kind) { return !!node.modifiers?.some(m => m.kind === kind); }
  function bindingNames(n) {
    if (ts.isIdentifier(n)) return [n.text];
    if (ts.isObjectBindingPattern(n) || ts.isArrayBindingPattern(n)) return n.elements.flatMap(e => ts.isOmittedExpression(e) ? [] : bindingNames(e.name));
    return [];
  }
  /** A module specifier from `file`: a file of a package (followed), Solid's API, or an unresolved external. */
  function target(file, src) {
    if (SOLID.test(src)) return { solid: true };
    if (src.startsWith(".")) {
      const base = path.resolve(path.dirname(file), src);
      for (const f of [base, ...[".js", ".jsx", ".mjs", ".cjs", ".ts", ".tsx"].map(x => base + x), ...["index.js", "index.jsx", "index.mjs", "index.ts", "index.tsx"].map(x => path.join(base, x))]) {
        if (fs.statSync(f, { throwIfNoEntry: false })?.isFile()) return { file: f };
      }
      return { external: src };
    }
    const f = implementationOf(src, path.dirname(file));
    return f ? { file: f, pkg: src } : { external: src };
  }

  // ---- values --------------------------------------------------------------------------------------------------
  // A value is { solid: name } | { node, file } (a function, class, variable's initializer) | { ctx } | { object: node,
  // file } | null (unknown).
  function exported(file, name, seen = new Set()) {
    const k = file + "\0" + name;
    if (seen.has(k)) return null;
    seen.add(k);
    const rec = load(file);
    if (!rec) return null;
    const e = rec.exports.get(name);
    if (e) {
      if (e.node) return valueOfNode(e.node, file);
      if (e.local) return local(rec, e.local);
      if (e.expr) return valueOfExpr(e.expr, file);
      if (e.src) { const t = target(file, e.src); return t.solid ? { solid: e.name } : t.file ? (e.name === "*" ? { module: t.file } : exported(t.file, e.name, seen)) : null; }
    }
    for (const s of rec.stars) { const t = target(file, s); if (t.file) { const v = exported(t.file, name, seen); if (v) return v; } }
    return null;
  }
  function local(rec, name) {
    const imp = rec.imports.get(name);
    if (imp) {
      const t = target(rec.file, imp.src);
      if (t.solid) return { solid: imp.name };
      if (!t.file) return { external: `${imp.src}:${imp.name}` };
      return imp.name === "*" ? { module: t.file } : exported(t.file, imp.name);
    }
    const d = rec.locals.get(name);
    return d ? valueOfNode(d, rec.file) : null;
  }
  function valueOfNode(d, file) {
    if (ts.isFunctionDeclaration(d) || ts.isClassDeclaration(d)) return { node: d, file };
    if (ts.isVariableDeclaration(d)) {
      if (!ts.isIdentifier(d.name)) return null;
      return d.initializer ? valueOfExpr(d.initializer, file, d) : null;
    }
    if (ts.isParameterDeclaration(d) || ts.isBindingElement(d)) return null;
    return null;
  }
  const strip = e => { while (e && (ts.isParenthesizedExpression(e) || ts.isAsExpression?.(e) || ts.isNonNullExpression(e) || ts.isTypeAssertionExpression?.(e) || ts.isSatisfiesExpression?.(e))) e = e.expression; return e; };
  function valueOfExpr(e, file, decl) {
    e = strip(e);
    if (!e) return null;
    if (ts.isFunctionExpression(e) || ts.isArrowFunction(e) || ts.isClassExpression(e)) return { node: e, file };
    if (ts.isIdentifier(e)) return resolveIdent(e, file);
    if (ts.isObjectLiteralExpression(e)) return { object: e, file };
    if (ts.isCallExpression(e)) {
      const callee = valueOfExpr(e.expression, file);
      if (callee?.solid === "createContext") return { ctx: decl ?? e, file, init: e };
      // Object.assign(Root, { Part }) — the root, with parts
      if (ts.isPropertyAccessExpression(e.expression) && ts.isIdentifier(e.expression.expression) && e.expression.expression.text === "Object" && e.expression.name.text === "assign" && e.arguments.length >= 2) {
        const root = valueOfExpr(e.arguments[0], file);
        const parts = e.arguments.slice(1).map(a => strip(a)).filter(a => ts.isObjectLiteralExpression(a));
        return root ? { ...root, parts: parts.map(object => ({ object, file })) } : null;
      }
      // a bundler's namespace object (`__exportAll({ Root: () => ButtonRoot })`): an object literal argument read
      // through getters; the call itself is a helper, read as the object it builds
      const lit = e.arguments.map(strip).find(a => a && ts.isObjectLiteralExpression(a));
      if (lit && e.arguments.length === 1) return { object: lit, file, getters: true };
      return null;
    }
    if (ts.isPropertyAccessExpression(e)) {
      const base = valueOfExpr(e.expression, file);
      return member(base, e.name.text);
    }
    return null;
  }
  function member(base, name) {
    if (!base) return null;
    if (base.module) return exported(base.module, name);
    if (base.solid) return base.solid === "*" ? { solid: name } : null;   // `import * as Solid from "solid-js"`
    for (const p of [...(base.object ? [base] : []), ...(base.parts ?? [])]) {
      for (const prop of p.object.properties) {
        const n = prop.name && (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name)) ? prop.name.text : null;
        if (n !== name) continue;
        if (ts.isShorthandPropertyAssignment(prop)) return resolveIdent(prop.name, p.file);
        if (ts.isMethodDeclaration(prop)) return { node: prop, file: p.file };
        if (ts.isPropertyAssignment(prop)) {
          const v = strip(prop.initializer);
          // a getter-style namespace (`Root: () => ButtonRoot`)
          if (p.getters && ts.isArrowFunction(v) && !ts.isBlock(v.body)) return valueOfExpr(v.body, p.file);
          return valueOfExpr(v, p.file);
        }
        if (ts.isGetAccessorDeclaration(prop)) { const r = returned(prop); return r ? valueOfExpr(r, p.file) : null; }
      }
    }
    if (base.ctx && name === "Provider") return base;   // Solid 1's `Context.Provider`
    return null;
  }
  const returned = fn => fn.body && ts.isBlock(fn.body) ? fn.body.statements.find(s => ts.isReturnStatement(s))?.expression : fn.body;
  /** An identifier's binding: the nearest enclosing scope that declares it, else the module's. */
  function resolveIdent(id, file) {
    const name = id.text;
    for (let n = id.parent; n; n = n.parent) {
      if (isFn(n)) {
        if (n.parameters.some(p => bindingNames(p.name).includes(name))) return { param: n, name };
        if (n.name && ts.isIdentifier(n.name) && n.name.text === name && !ts.isFunctionDeclaration(n)) return { node: n, file };
      }
      const stmts = ts.isBlock(n) || ts.isSourceFile(n) || ts.isModuleBlock(n) ? n.statements : ts.isCaseClause(n) || ts.isDefaultClause(n) ? n.statements : null;
      if (!stmts || ts.isSourceFile(n)) continue;
      for (const st of stmts) {
        if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st)) && st.name?.text === name) return { node: st, file };
        if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) {
          if (ts.isIdentifier(d.name) && d.name.text === name) return d.initializer ? { ...valueOfExpr(d.initializer, file, d), decl: d } : { decl: d };
          if (bindingNames(d.name).includes(name)) return { decl: d, bound: true };
        }
      }
    }
    const rec = load(file);
    return rec ? local(rec, name) : null;
  }
  const isFn = n => ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isArrowFunction(n) || ts.isMethodDeclaration(n) || ts.isGetAccessorDeclaration(n) || ts.isSetAccessorDeclaration(n) || ts.isConstructorDeclaration(n);
  // where: the file as it sits under node_modules (`@kobalte/core/dist/dialog/x.jsx:12`), else from `from`
  // where: a file of the package itself from the package's folder (`dist/dialog/x.jsx:12`), another package's as it sits
  // under node_modules (`@kobalte/utils/dist/index.js:3`), a local module from `from`
  const home = spec.startsWith(".") || path.isAbsolute(spec) ? path.resolve(from) + path.sep : (() => { for (let d = path.dirname(entry); ; d = path.dirname(d)) { if (fs.existsSync(path.join(d, "package.json"))) return d + path.sep; if (path.dirname(d) === d) return null; } })();
  const at = (node, file) => {
    const i = file.lastIndexOf(`${path.sep}node_modules${path.sep}`);
    const rel = home && file.startsWith(home) && i < home.length ? file.slice(home.length) : i >= 0 ? file.slice(i + 14) : path.relative(from, file);
    const sf = node.getSourceFile(), lc = sf.getLineAndCharacterOfPosition(node.getStart());
    // a minified file's line says little: its column too
    const starts = sf.getLineStarts();
    const long = (starts[lc.line + 1] ?? sf.text.length) - starts[lc.line] > 1000;
    return `${rel.split(path.sep).join("/")}:${lc.line + 1}${long ? `:${lc.character + 1}` : ""}`;
  };
  const calleeName = c => ts.isIdentifier(c) ? c.text : ts.isPropertyAccessExpression(c) ? c.name.text : "(call)";

  // ---- contexts ------------------------------------------------------------------------------------------------
  const ctxNames = new Map();   // ctx node → { name, why, hasDefault }
  function ctxInfo(v) {
    const node = v.ctx;
    if (ctxNames.has(node)) return ctxNames.get(node);
    const binding = ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) ? node.name.text : "context";
    const args = v.init?.arguments ?? [];
    const a0 = args[0] && strip(args[0]);
    // `createContext()`, `(undefined)`, `(null)`: no value without a provider (null is the usual "none" sentinel)
    const hasDefault = !!a0 && !(ts.isIdentifier(a0) && a0.text === "undefined") && !ts.isVoidExpression(a0) && a0.kind !== K.NullKeyword;
    const info = { binding, hasDefault, at: at(node, v.file), name: null, exportedAs: null };
    ctxNames.set(node, info);
    return info;
  }

  // ---- summaries -----------------------------------------------------------------------------------------------
  const memo = new Map();
  function summary(v, depth = 0) {
    if (!v?.node || !isFn(v.node) && !ts.isClassDeclaration(v.node)) return null;
    const fn = v.node;
    if (memo.has(fn)) return memo.get(fn);
    const s = { reads: [], provides: [], setup: [], throws: [], opaque: new Set(), async: null, renders: [], partial: false };
    memo.set(fn, s);
    if (ts.isClassDeclaration(fn)) return s;
    if (depth > (opts.maxDepth ?? LIMITS.depth)) { s.partial = true; s.opaque.add("(depth)"); return s; }
    if (has(fn, K.AsyncKeyword)) s.async = at(fn, v.file);
    walk(fn.body, v.file, s, depth, new Set());
    // a fresh instance it constructs and answers (`return new QueryClient(…)`): each call makes another, as a primitive's
    // does (2026-12-14, after review: the tracker's `makeClient` was drafted io with no decision, and re-asked its server
    // when hydrating). Not an error (a failure's value), nor a promise (an answer that comes later)
    if (!s.async) for (const r of answers(fn)) {
      const e = strip(r);
      if (!e || !ts.isNewExpression(e)) continue;
      const cls = ts.isIdentifier(e.expression) ? e.expression.text : ts.isPropertyAccessExpression(e.expression) ? e.expression.getText() : "(a class)";
      if (ERRORS.has(cls) || cls === "Promise") continue;
      s.setup.push({ what: `new ${cls}`, at: at(e, v.file) });
    }
    return s;
  }
  /** What a function answers: its concise body, or each `return`'s value not inside a nested function. */
  function answers(fn) {
    if (!fn.body) return [];
    if (!ts.isBlock(fn.body)) return [fn.body];
    const out = [];
    const visit = n => { if (isFn(n) || ts.isClassDeclaration(n) || ts.isClassExpression(n)) return; if (ts.isReturnStatement(n) && n.expression) out.push(n.expression); n.forEachChild(visit); };
    fn.body.forEachChild(visit);
    return out;
  }
  /** Walk what runs when the function body runs: nested functions only where they run now (an IIFE, untrack, array
   *  callbacks, a computation's function). `provided`: contexts an enclosing JSX provider gives. */
  function walk(node, file, s, depth, provided) {
    if (!node) return;
    const visit = (n, prov) => {
      if (isFn(n) || ts.isClassDeclaration(n) || ts.isClassExpression(n)) return;   // deferred: not on this call's path
      if (ts.isThrowStatement(n)) { s.throws.push({ cls: thrownClass(n.expression, file), at: at(n, file) }); }
      if (ts.isCallExpression(n)) {
        call(n, file, s, depth, prov);
        // the function arguments that run now
        const callee = valueOfExpr(n.expression, file);
        const now = callee?.solid && (COMPUTE.has(callee.solid) || SYNC.has(callee.solid)) ? (COMPUTE.has(callee.solid) ? [n.arguments[0]] : n.arguments) : ts.isPropertyAccessExpression(n.expression) && ARRAY_SYNC.has(n.expression.name.text) ? [n.arguments[0]] : [];
        for (const a of now) { const f = a && strip(a); if (f && (ts.isArrowFunction(f) || ts.isFunctionExpression(f))) walk(f.body, file, s, depth, prov); }
        if (isFn(strip(n.expression) ?? n)) { const f = strip(n.expression); walk(f.body, file, s, depth, prov); }   // an IIFE
      }
      if (ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n)) { const inner = element(n, file, s, depth, prov); n.forEachChild(c => visit(c, inner)); return; }
      n.forEachChild(c => visit(c, prov));
    };
    visit(node, provided);
  }
  function thrownClass(e, file) {
    e = strip(e);
    if (e && (ts.isNewExpression(e) || ts.isCallExpression(e)) && ts.isIdentifier(e.expression)) {
      const n = e.expression.text;
      if (ERRORS.has(n)) return n;
      const v = resolveIdent(e.expression, file);
      if (v?.node && (ts.isClassDeclaration(v.node) || ts.isClassExpression(v.node))) return n;
      return `${n} (unresolved)`;
    }
    return "(a value it rethrows)";
  }
  function call(n, file, s, depth, provided) {
    const callee = valueOfExpr(n.expression, file);
    const where = at(n, file);
    if (callee?.solid) {
      const api = callee.solid;
      if (api === "useContext") {
        const c = n.arguments[0] && valueOfExpr(n.arguments[0], file);
        if (c?.ctx) {
          const info = ctxInfo(c);
          if (!provided.has(c.ctx)) s.reads.push({ ctx: c.ctx, info, at: where, guard: guardOf(n, file), chain: [] });
        } else s.opaque.add("useContext(?)");
      } else if (SETUP.has(api)) s.setup.push({ what: api, at: where });
      else if (api === "createComponent") element(n, file, s, depth, provided);
      return;
    }
    if (callee?.node) {
      const sub = summary(callee, depth + 1);
      if (sub) merge(s, sub, `${nameOf(callee.node) ?? calleeName(n.expression)} (${where})`, provided);
      return;
    }
    // what it cannot follow: a method of a value, an external package without its code
    const head = ts.isPropertyAccessExpression(n.expression) ? rootIdent(n.expression) : ts.isIdentifier(n.expression) ? n.expression.text : null;
    if (head && BUILTIN.has(head)) return;
    s.opaque.add(calleeName(n.expression));
  }
  const rootIdent = e => { while (ts.isPropertyAccessExpression(e) || ts.isElementAccessExpression(e) || ts.isCallExpression(e)) e = e.expression; return ts.isIdentifier(e) ? e.text : null; };
  const nameOf = node => node.name && ts.isIdentifier(node.name) ? node.name.text : ts.isVariableDeclaration(node.parent) && ts.isIdentifier(node.parent.name) ? node.parent.name.text : null;
  // what a callee shows, once per place it shows it (a function called from many places is not counted many times)
  const CAP = 64;
  const add = (list, x, key) => { if (list.length < CAP && !list.some(y => key(y) === key(x))) list.push(x); };
  function merge(s, sub, via, provided) {
    for (const r of sub.reads) if (!provided.has(r.ctx)) add(s.reads, { ...r, chain: [via, ...r.chain] }, y => y.at);
    for (const x of sub.setup) add(s.setup, { ...x, via }, y => y.at);
    for (const x of sub.throws) add(s.throws, { ...x, via }, y => y.at);
    for (const o of sub.opaque) s.opaque.add(o);
    if (sub.partial) s.partial = true;
  }
  /** What guards a context read: the read's value tested and a throw or warning on the failing side, in the function
   *  that reads it or one it is passed to (`invariant(useContext(C), …)`). */
  function guardOf(callNode, file) {
    const fn = enclosingFn(callNode);
    let p = callNode.parent;
    while (p && (ts.isParenthesizedExpression(p) || ts.isNonNullExpression(p))) p = p.parent;
    // passed straight to a function: does that function throw or warn under a test of that parameter?
    if (p && ts.isCallExpression(p) && p.arguments.includes(callNode)) {
      const g = valueOfExpr(p.expression, file);
      if (g?.node && isFn(g.node)) { const i = p.arguments.indexOf(callNode); const param = g.node.parameters[i]; if (param && ts.isIdentifier(param.name)) { const r = guarded(g.node, param.name.text); if (r) return { ...r, by: nameOf(g.node) }; } }
      return null;
    }
    if (p && ts.isVariableDeclaration(p) && ts.isIdentifier(p.name) && fn) return guarded(fn, p.name.text);
    return null;
  }
  function guarded(fn, name) {
    let out = null;
    const visit = n => {
      if (out || (n !== fn && isFn(n))) return;
      if (ts.isIfStatement(n) && mentions(n.expression, name)) {
        const kind = failing(n.thenStatement);
        if (kind) { out = { kind, at: at(n, n.getSourceFile().fileName) }; return; }
      }
      // `if (!c) throw …` written as `c || fail()` / `c ?? fail()`, and a conditional expression
      if (ts.isBinaryExpression(n) && [K.BarBarToken, K.QuestionQuestionToken].includes(n.operatorToken.kind) && mentions(n.left, name)) {
        const kind = failing(n.right);
        if (kind) { out = { kind, at: at(n, n.getSourceFile().fileName) }; return; }
      }
      n.forEachChild(visit);
    };
    visit(fn.body);
    return out;
  }
  const mentions = (e, name) => { let hit = false; const v = n => { if (hit) return; if (ts.isIdentifier(n) && n.text === name) hit = true; else n.forEachChild(v); }; v(e); return hit; };
  function failing(st) {
    let kind = null;
    const v = n => {
      if (kind || (isFn(n))) return;
      if (ts.isThrowStatement(n)) kind = "throws";
      else if (ts.isCallExpression(n) && ts.isPropertyAccessExpression(n.expression) && ts.isIdentifier(n.expression.expression) && n.expression.expression.text === "console" && /^(warn|error)$/.test(n.expression.name.text)) kind = "warns";
      else n.forEachChild(v);
    };
    v(st);
    return kind;
  }
  const enclosingFn = n => { for (let p = n.parent; p; p = p.parent) if (isFn(p)) return p; return null; };

  /** A JSX element or `createComponent(X, props)`: a context provider (its children see the context), or a component
   *  it renders (what that component reads, unless a provider around it gives it). Returns the contexts provided
   *  inside it. */
  function element(n, file, s, depth, provided) {
    let tag, attrs;
    if (ts.isCallExpression(n)) { tag = n.arguments[0]; attrs = n.arguments[1] && strip(n.arguments[1]); }
    else { const open = ts.isJsxElement(n) ? n.openingElement : n; tag = open.tagName; attrs = open.attributes; }
    if (!tag) return provided;
    if (ts.isIdentifier(tag) && /^[a-z]/.test(tag.text) && !ts.isCallExpression(n)) return provided;   // an intrinsic element
    const v = ts.isJsxNamespacedName?.(tag) ? null : valueOfExpr(tag, file);
    if (v?.ctx) {
      const info = ctxInfo(v);
      const hasValue = attrs && (ts.isJsxAttributes(attrs) ? attrs.properties.some(p => p.name?.getText() === "value") : ts.isObjectLiteralExpression(attrs) && attrs.properties.some(p => p.name?.getText() === "value"));
      const kids = ts.isJsxElement(n) ? n.children.some(c => /\bchildren\b/.test(c.getText())) : attrs && /\bchildren\b/.test(attrs.getText());
      s.provides.push({ ctx: v.ctx, info, at: at(n, file), wraps: !!kids, value: !!hasValue });
      return new Set([...provided, v.ctx]);
    }
    if (v?.node) {
      const sub = summary(v, depth + 1);
      if (sub) {
        merge(s, sub, `renders ${nameOf(v.node) ?? tag.getText()} (${at(n, file)})`, provided);
        s.renders.push(v);
        // a component it renders that provides around its children: around this element's children
        const kids = ts.isJsxElement(n) ? n.children.filter(c => c.getText().trim()) : [];
        // explicit children win over a spread's
        const theirs = kids.length ? kids.some(c => /\bchildren\b/.test(c.getText())) : (attrs && ts.isJsxAttributes(attrs) && attrs.properties.some(p => (p.name?.getText() === "children" && /\bchildren\b/.test(p.getText())) || (ts.isJsxSpreadAttribute(p) && /\bprops\b|\bothers\b|\brest\b/.test(p.expression.getText()))));
        for (const x of sub.provides) if (x.wraps && x.value && !s.provides.some(y => y.ctx === x.ctx)) s.provides.push({ ...x, wraps: !!theirs, around: theirs ? null : kids.map(c => c.getText().trim().slice(0, 30)).join(" ") || "what it renders", via: `${nameOf(v.node) ?? tag.getText()} (${at(n, file)})` });
      }
    } else if (!v?.solid && !(ts.isIdentifier(tag) && /^[a-z]/.test(tag.text))) s.opaque.add(`<${tag.getText()}>`);
    return provided;
  }

  // ---- callbacks -----------------------------------------------------------------------------------------------
  /** When the function at `fn`'s parameter `index` (one of its fields, `field`) is called: `{ verdict: "later" |
   *  "during" | "unknown", sites: [{ when, at, why }] }`. */
  const timings = new Map();
  function callbackTiming(fnv, index, field, depth = 0, seen = new Set()) {
    const fn = fnv?.node;
    if (!fn || !isFn(fn)) return { verdict: "unknown", sites: [], why: "not a function it can read" };
    const key = `${fn.pos}:${fnv.file}:${index}:${field ?? ""}`;
    if (timings.has(key)) return timings.get(key);
    if (seen.has(key) || depth > (opts.maxDepth ?? LIMITS.depth)) return { verdict: "unknown", sites: [{ when: "unknown", why: "too deep" }] };
    seen = new Set([...seen, key]);
    const param = fn.parameters[index];
    if (!param) return { verdict: "unknown", sites: [] };
    const sites = [];
    const file = fnv.file;
    // the values that hold the callback: the parameter (or, for a field, aliases of the record holding it)
    const holders = new Map();   // identifier name → { exclude, only, direct }
    if (ts.isIdentifier(param.name)) holders.set(param.name.text, field ? { record: true, exclude: new Set(), only: null } : { direct: true });
    else if (ts.isObjectBindingPattern(param.name) && field) {
      for (const el of param.name.elements) {
        const key0 = (el.propertyName ?? el.name).getText();
        if (el.dotDotDotToken && ts.isIdentifier(el.name)) holders.set(el.name.text, { record: true, exclude: new Set(param.name.elements.filter(x => !x.dotDotDotToken).map(x => (x.propertyName ?? x.name).getText())), only: null });
        else if (key0 === field && ts.isIdentifier(el.name)) holders.set(el.name.text, { direct: true });
      }
    }
    // aliases of the record (`merge(defaults, props)`, `omit(props, "a")`, `splitProps(props, ["a"])`, `const p = props`)
    if (field) {
      const decls = [];
      const v = n => { if (n !== fn && isFn(n) && !ts.isArrowFunction(n)) return; if (ts.isVariableDeclaration(n) && n.initializer) decls.push(n); n.forEachChild(v); };
      v(fn.body);
      for (let round = 0; round < 3; round++) for (const d of decls) {
        const init = strip(d.initializer);
        const from = rec => rec && holders.get(rec)?.record ? holders.get(rec) : null;
        if (ts.isIdentifier(init) && from(init.text) && ts.isIdentifier(d.name)) holders.set(d.name.text, from(init.text));
        else if (ts.isCallExpression(init)) {
          const c = valueOfExpr(init.expression, file);
          const args = init.arguments.map(strip);
          const src = args.find(a => ts.isIdentifier(a) && from(a.text));
          if (!src || !c?.solid) continue;
          const base = from(src.text);
          const strs = args.flatMap(a => ts.isStringLiteral(a) ? [a.text] : ts.isArrayLiteralExpression(a) ? a.elements.filter(ts.isStringLiteral).map(x => x.text) : []);
          if (/^(merge|mergeProps)$/.test(c.solid) && ts.isIdentifier(d.name)) holders.set(d.name.text, base);
          else if (c.solid === "omit" && ts.isIdentifier(d.name)) holders.set(d.name.text, { ...base, exclude: new Set([...base.exclude, ...strs]) });
          else if (c.solid === "splitProps" && ts.isArrayBindingPattern(d.name)) {
            const groups = args.slice(1).filter(ts.isArrayLiteralExpression).map(a => a.elements.filter(ts.isStringLiteral).map(x => x.text));
            d.name.elements.forEach((el, i) => { if (ts.isOmittedExpression(el) || !ts.isIdentifier(el.name)) return; holders.set(el.name.text, i < groups.length ? { record: true, exclude: new Set(), only: new Set(groups[i]) } : { ...base, exclude: new Set([...base.exclude, ...groups.flat()]) }); });
          }
        } else if (ts.isIdentifier(init) && holders.get(init.text)?.record && ts.isObjectBindingPattern(d.name)) {
          for (const el of d.name.elements) if ((el.propertyName ?? el.name).getText() === field && ts.isIdentifier(el.name)) holders.set(el.name.text, { direct: true });
        }
      }
    }
    const carries = h => h.record && !h.exclude.has(field) && (!h.only || h.only.has(field));
    const visit = n => {
      // a direct holder read: `cb`, `props.onX`, `props["onX"]`
      let site = null;
      if (ts.isIdentifier(n) && holders.get(n.text)?.direct && isReference(n) && resolvesTo(n, fn)) site = n;
      if (field && (ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) && ts.isIdentifier(n.expression) && holders.get(n.expression.text) && carries(holders.get(n.expression.text)) && resolvesTo(n.expression, fn)) {
        const k = ts.isPropertyAccessExpression(n) ? n.name.text : ts.isStringLiteral(n.argumentExpression) ? n.argumentExpression.text : null;
        if (k === field) site = n;
      }
      if (site) { sites.push(...valueSite(site, file, fn, depth, seen)); return; }
      // the whole record read otherwise: passed on, stored, indexed by a computed key — the callback may go with it
      if (field && ts.isIdentifier(n) && holders.get(n.text)?.record && carries(holders.get(n.text)) && isReference(n) && resolvesTo(n, fn)) {
        const p = n.parent;
        const fieldRead = (ts.isPropertyAccessExpression(p) && p.expression === n) || (ts.isElementAccessExpression(p) && p.expression === n && ts.isStringLiteral(p.argumentExpression));
        const aliasing = (ts.isVariableDeclaration(p) && p.initializer === n) || (ts.isCallExpression(p) && p.arguments.includes(n) && /^(merge|mergeProps|omit|splitProps)$/.test(valueOfExpr(p.expression, file)?.solid ?? ""));
        if (!fieldRead && !aliasing && !ts.isJsxSpreadAttribute(p)) {
          if (ts.isCallExpression(p) && p.arguments.includes(n)) {
            const g = valueOfExpr(p.expression, file);
            const here = carrier(p, file, fn, depth, seen, `the record passed to ${calleeName(p.expression)} at ${at(p, file)}`);
            if (g?.node && isFn(g.node)) {
              const inner = callbackTiming(g, p.arguments.indexOf(n), field, depth + 1, seen);
              sites.push(...inner.sites.map(x => x.when === "during" ? { ...here, why: `${here.why} → ${x.why}` } : x.when === "later" ? { ...x, why: `${here.why} → ${x.why}` } : { ...x, why: `${here.why} → ${x.why}` }));
              if (here.when === "later") for (const x of sites.slice(-inner.sites.length)) if (x.when === "during") x.when = "later";
            } else sites.push({ when: "unknown", why: `the record is passed to ${calleeName(p.expression)} at ${at(p, file)}, which it cannot read` });
          } else sites.push({ when: "unknown", why: `the record escapes at ${at(n, file)}` });
          return;
        }
      }
      // the record spread into an element or a component: the callback goes with it
      if (field && ts.isJsxSpreadAttribute(n) && ts.isIdentifier(strip(n.expression)) && holders.get(strip(n.expression).text) && carries(holders.get(strip(n.expression).text))) {
        sites.push(...attrSite(n.parent.parent, field, file, depth, seen, `spread at ${at(n, file)}`));
        return;
      }
      n.forEachChild(visit);
    };
    visit(fn.body);
    const verdict = !sites.length ? "unknown" : sites.some(x => x.when === "during") ? "during" : sites.every(x => x.when === "later") ? "later" : sites.every(x => x.when === "later" || x.when === "result") && sites.some(x => x.when === "result") ? "result" : "unknown";
    const r = { verdict, sites, why: sites.length ? describe(sites, verdict) : "not called where it could see" };
    timings.set(key, r);
    return r;
  }
  /** An identifier that reads a binding (not a property's name, a key, an attribute's name). */
  const isReference = n => !((ts.isPropertyAccessExpression(n.parent) && n.parent.name === n) || (ts.isPropertyAssignment(n.parent) && n.parent.name === n) ||
    ts.isJsxAttribute(n.parent) || (ts.isMethodDeclaration(n.parent) && n.parent.name === n) || (ts.isBindingElement(n.parent) && n.parent.propertyName === n) || isDeclName(n));
  const isDeclName = n => (ts.isParameterDeclaration(n.parent) || ts.isVariableDeclaration(n.parent) || ts.isBindingElement(n.parent)) && n.parent.name === n;
  /** Whether `id` refers to a binding of `fn` (not one a nested function shadows). */
  function resolvesTo(id, fn) {
    for (let p = id.parent; p && p !== fn; p = p.parent) {
      if (isFn(p) && p.parameters.some(q => bindingNames(q.name).includes(id.text))) return false;
    }
    return true;
  }
  function describe(sites, verdict) {
    const pick = verdict === "during" ? sites.filter(x => x.when === "during") : verdict === "later" ? sites : sites.filter(x => x.when !== "later");
    return [...new Set(pick.slice(0, 2).map(x => x.why))].join("; ") + (pick.length > 2 ? `; ${pick.length - 2} more` : "");
  }
  /** A read of the callback: called here, passed on, or set on an element or a component. */
  function valueSite(node, file, fn, depth, seen) {
    let p = node.parent, child = node;
    while (p && (ts.isParenthesizedExpression(p) || ts.isNonNullExpression(p) || ts.isAsExpression?.(p))) { child = p; p = p.parent; }
    // a test of it (`if (cb)`, `!cb`, `typeof cb`, `cb && …`, `cb === x`): no call
    if (p && ((ts.isIfStatement(p) && p.expression === child) || (ts.isConditionalExpression(p) && p.condition === child) || ts.isTypeOfExpression(p) ||
      (ts.isPrefixUnaryExpression(p) && p.operator === K.ExclamationToken) ||
      (ts.isBinaryExpression(p) && ([K.EqualsEqualsEqualsToken, K.ExclamationEqualsEqualsToken, K.EqualsEqualsToken, K.ExclamationEqualsToken].includes(p.operatorToken.kind) || (p.operatorToken.kind === K.AmpersandAmpersandToken && p.left === child))))) return [];
    // handed to removeEventListener (directly or bound): taken off, not called
    if (p && ts.isCallExpression(p) && p.arguments.includes(child) && ts.isPropertyAccessExpression(p.expression) &&
      (p.expression.name.text === "removeEventListener" || (p.expression.name.text === "bind" && ts.isPropertyAccessExpression(p.expression.expression) && p.expression.expression.name.text === "removeEventListener"))) return [];
    // called: `cb()`, `cb?.()`, `cb.call(…)`
    if (p && ts.isCallExpression(p) && p.expression === child) return [carrier(p, file, fn, depth, seen, `called at ${at(p, file)}`)];
    if (p && ts.isPropertyAccessExpression(p) && /^(call|apply)$/.test(p.name.text) && ts.isCallExpression(p.parent)) return [carrier(p.parent, file, fn, depth, seen, `called at ${at(p.parent, file)}`)];
    // a JSX attribute's value
    if (p && ts.isJsxExpression(p) && ts.isJsxAttribute(p.parent)) return attrSite(p.parent.parent.parent, p.parent.name.getText(), file, depth, seen, `${p.parent.name.getText()} at ${at(p, file)}`);
    // an argument: what the callee does with that parameter, at the time the call runs
    if (p && ts.isCallExpression(p) && p.arguments.includes(child)) {
      const g = valueOfExpr(p.expression, file);
      const idx = p.arguments.indexOf(child);
      const here = carrier(p, file, fn, depth, seen, `passed to ${calleeName(p.expression)} at ${at(p, file)}`);
      if (g?.solid) return [{ ...solidArg(g.solid, idx, here), why: `given to ${g.solid} at ${at(p, file)}` }];
      if (LATER_GLOBALS.has(calleeName(p.expression)) && ts.isIdentifier(p.expression)) return [{ when: "later", why: `given to ${p.expression.text} at ${at(p, file)}` }];
      if (ts.isPropertyAccessExpression(p.expression) && p.expression.name.text === "addEventListener") return [{ when: "later", why: `a ${literal(p.arguments[0]) ?? "DOM"} listener at ${at(p, file)}` }];
      if (ts.isPropertyAccessExpression(p.expression) && /^(then|catch|finally)$/.test(p.expression.name.text)) return [{ when: "later", why: `a promise's .${p.expression.name.text} at ${at(p, file)}` }];
      if (g?.node && isFn(g.node)) {
        const inner = callbackTiming(g, idx, null, depth + 1, seen);
        // called by the callee when it runs: as late as the call; given to something later by it: later; in the function
        // it returns: as late as that is called here
        const res = inner.sites.some(x => x.when === "result") ? resultCall(p, file, fn, depth, seen) : null;
        return inner.sites.map(x => x.when === "during" ? { ...here, why: `${here.why} → ${x.why}` } : x.when === "result" ? { ...res, why: `${here.why} → ${x.why} → ${res.why}` } : { ...x, why: `${here.why} → ${x.why}` });
      }
      return [{ when: "unknown", why: `passed to ${calleeName(p.expression)} at ${at(p, file)}, which it cannot read` }];
    }
    // a property of an object literal given to createComponent (compiled JSX): an attribute
    if (p && ts.isPropertyAssignment(p) && ts.isObjectLiteralExpression(p.parent) && ts.isCallExpression(p.parent.parent)) {
      const c = valueOfExpr(p.parent.parent.expression, file);
      if (c?.solid === "createComponent" && p.parent.parent.arguments[1] === p.parent) return attrSite(p.parent.parent, p.name.getText(), file, depth, seen, `${p.name.getText()} at ${at(p, file)}`);
    }
    // a field of a record given to a function: what that function does with that field
    const fieldArg = objectArg(p, file, depth, seen, `${p && (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) ? p.name.getText() : "?"} at ${at(node, file)}`);
    if (fieldArg) return fieldArg;
    return [{ when: "unknown", why: `stored or returned at ${at(node, file)}` }];
  }
  const literal = e => e && ts.isStringLiteral(e) ? `"${e.text}"` : null;
  /** Whether an `await` of `fn` (not of a nested function) ends before `node` starts. */
  function awaitsBefore(fn, node) {
    let found = false;
    const v = n => { if (found || (n !== fn && isFn(n))) return; if (ts.isAwaitExpression(n) && n.end <= node.getStart() && !(node.pos >= n.pos && node.end <= n.end)) { found = true; return; } n.forEachChild(v); };
    v(fn.body);
    return found;
  }
  /** When the result of the call `c` is itself called: `c(…)(…)` right away, as late as that call runs. */
  function resultCall(c, file, fn, depth, seen) {
    let p = c.parent, child = c;
    while (p && ts.isParenthesizedExpression(p)) { child = p; p = p.parent; }
    if (p && ts.isCallExpression(p) && p.expression === child) return carrier(p, file, fn, depth, seen, `its result called at ${at(p, file)}`);
    return { when: "unknown", why: `its result is kept at ${at(c, file)}` };
  }
  /** `g({ field: <value> })`: when `g` calls that field (a resolvable function; null otherwise). */
  function objectArg(p, file, depth, seen, label) {
    if (!p || !(ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) || !ts.isObjectLiteralExpression(p.parent)) return null;
    let o = p.parent, c = o.parent;
    while (c && ts.isParenthesizedExpression(c)) { o = c; c = c.parent; }
    if (!c || !ts.isCallExpression(c) || !c.arguments.includes(o)) return null;
    const g = valueOfExpr(c.expression, file);
    if (!g?.node || !isFn(g.node)) return null;
    const t = callbackTiming(g, c.arguments.indexOf(o), p.name.getText(), depth + 1, seen);
    const name = nameOf(g.node) ?? calleeName(c.expression);
    if (!t.sites.length) return [{ when: "unknown", why: `${label} → ${name} does not call it where it could see` }];
    return t.sites.map(x => ({ ...x, why: `${label} → ${name}: ${x.why}` }));
  }
  function solidArg(api, idx, here) {
    if (COMPUTE.has(api) && idx === 0) return { when: "during" };   // a computation's function: tracked
    if (/^(createEffect|createRenderEffect|createTrackedEffect)$/.test(api) && idx === 1) return { when: "later" };   // the effect's callback: after the computation, untracked
    if (/^(onCleanup|onSettled|onMount)$/.test(api)) return { when: "later" };
    if (SYNC.has(api)) return here;
    return { when: "unknown" };
  }
  /** An attribute (or spread) on the element `el`: a DOM listener on an intrinsic element, else whatever the component
   *  does with that prop. */
  function attrSite(el, name, file, depth, seen, label) {
    const isCall = ts.isCallExpression(el);
    const tag = isCall ? el.arguments[0] : el.tagName;
    if (!tag) return [{ when: "unknown", why: label }];
    const intrinsic = !isCall && ts.isIdentifier(tag) && /^[a-z]/.test(tag.text);
    const event = /^on(:|[A-Z])/.test(name);
    if (intrinsic) return [{ when: event ? "later" : "unknown", why: event ? `a DOM ${name.replace(/^on:?/, "").toLowerCase()} listener on <${tag.text}> (${label})` : `<${tag.text}> ${name} (${label})` }];
    const v = valueOfExpr(tag, file);
    if (v?.solid === "Dynamic" || v?.solid === "dynamic") return [{ when: event ? "later" : "unknown", why: `${event ? `a DOM ${name.replace(/^on:?/, "").toLowerCase()} listener` : name} on <Dynamic> when it renders a tag (${label})` }];
    if (v?.node && isFn(v.node)) {
      const inner = callbackTiming(v, 0, name, depth + 1, seen);
      if (!inner.sites.length) return [{ when: "unknown", why: `${label} → <${nameOf(v.node) ?? tag.getText()}> does not call ${name} where it could see` }];
      return inner.sites.map(x => ({ ...x, why: `${label} → <${nameOf(v.node) ?? tag.getText()}>: ${x.why}` }));
    }
    return [{ when: "unknown", why: `${label} → <${tag.getText()}>, which it cannot read` }];
  }
  /** When the function enclosing `node` runs, relative to `fn` running: `during` when it is `fn` itself (or runs now),
   *  `later` for a listener, a timer, a promise continuation, an effect's callback. */
  function carrier(node, file, fn, depth, seen, what) {
    const e = enclosingFn(node);
    // after an `await` in its async function: a later microtask, whenever that function was called
    if (e && has(e, K.AsyncKeyword) && awaitsBefore(e, node)) return { when: "later", why: `${what}, after an await (${at(node, file)})` };
    if (!e || e === fn) return { when: "during", why: `${what}, while it runs` };
    // a function value: how is it used?
    let p = e.parent, child = e;
    while (p && (ts.isParenthesizedExpression(p) || ts.isAsExpression?.(p))) { child = p; p = p.parent; }
    if (p && ts.isCallExpression(p) && p.expression === child) return carrier(p, file, fn, depth, seen, what);   // an IIFE
    if (p && ts.isCallExpression(p) && p.arguments.includes(child)) {
      const g = valueOfExpr(p.expression, file);
      const idx = p.arguments.indexOf(child);
      if (g?.solid) { const r = solidArg(g.solid, idx, null); if (r?.when === "during" || r?.when === "later") return { when: r.when, why: `${what}, in ${g.solid}'s ${idx === 0 ? "function" : "callback"} (${at(p, file)})` }; if (SYNC.has(g.solid)) return carrier(p, file, fn, depth, seen, what); return { when: "unknown", why: `${what}, in a function given to ${g.solid}` }; }
      if (ts.isIdentifier(p.expression) && LATER_GLOBALS.has(p.expression.text)) return { when: "later", why: `${what}, in ${p.expression.text} (${at(p, file)})` };
      if (ts.isPropertyAccessExpression(p.expression) && p.expression.name.text === "addEventListener") return { when: "later", why: `${what}, in a ${literal(p.arguments[0]) ?? "DOM"} listener (${at(p, file)})` };
      if (ts.isPropertyAccessExpression(p.expression) && /^(then|catch|finally)$/.test(p.expression.name.text)) return { when: "later", why: `${what}, in a promise's .${p.expression.name.text} (${at(p, file)})` };
      if (ts.isPropertyAccessExpression(p.expression) && ARRAY_SYNC.has(p.expression.name.text)) return carrier(p, file, fn, depth, seen, what);
      if (g?.node && isFn(g.node)) {
        const inner = callbackTiming(g, idx, null, depth + 1, seen);
        if (inner.verdict === "later") return { when: "later", why: `${what}, in a function ${nameOf(g.node) ?? "it"} calls later (${inner.why})` };
        if (inner.verdict === "during") { const outer = carrier(p, file, fn, depth, seen, what); return { ...outer, why: `${outer.why} (via ${nameOf(g.node) ?? "a helper"})` }; }
      }
      return { when: "unknown", why: `${what}, in a function given to ${calleeName(p.expression)}` };
    }
    if (p && ts.isJsxExpression(p) && ts.isJsxAttribute(p.parent)) {
      const r = attrSite(p.parent.parent.parent, p.parent.name.getText(), file, depth, seen, `${p.parent.name.getText()} at ${at(p, file)}`);
      return r.some(x => x.when === "during") ? { when: "during", why: `${what} → ${r.find(x => x.when === "during").why}` } : r.every(x => x.when === "later") ? { when: "later", why: `${what} → ${r[0].why}` } : { when: "unknown", why: `${what} → ${r[0]?.why ?? "?"}` };
    }
    // `const onClick = (e) => { … }` — wherever that name is used
    if (p && ts.isVariableDeclaration(p) && ts.isIdentifier(p.name)) {
      const scope = enclosingFn(p) ?? p.getSourceFile();
      const refs = [];
      const v = n => { if (ts.isIdentifier(n) && n.text === p.name.text && n !== p.name && isReference(n)) refs.push(n); n.forEachChild(v); };
      v(scope);
      const rs = refs.flatMap(r => valueSite(r, file, fn, depth, seen)).map(x => ({ ...x, why: `${what} → ${x.why}` }));
      if (!rs.length) return { when: "unknown", why: `${what}, in ${p.name.text}, which nothing it read uses` };
      return rs.some(x => x.when === "during") ? rs.find(x => x.when === "during") : rs.every(x => x.when === "later") ? rs[0] : rs.find(x => x.when === "unknown");
    }
    // the function the callee hands back: as late as its caller calls that (`handleSubmit(form, cb)(event)`)
    if (p && (ts.isReturnStatement(p) || ((ts.isArrowFunction(p)) && p.body === child))) {
      const g = enclosingFn(e);
      if (g === fn) return { when: "result", why: `${what}, in the function it returns (${at(e, file)})` };
    }
    if (p && ts.isPropertyAssignment(p) && ts.isObjectLiteralExpression(p.parent) && ts.isCallExpression(p.parent.parent) && valueOfExpr(p.parent.parent.expression, file)?.solid === "createComponent") {
      const r = attrSite(p.parent.parent, p.name.getText(), file, depth, seen, `${p.name.getText()} at ${at(p, file)}`);
      return r.every(x => x.when === "later") && r.length ? { when: "later", why: `${what} → ${r[0].why}` } : { when: r.some(x => x.when === "during") ? "during" : "unknown", why: `${what} → ${r[0]?.why ?? "?"}` };
    }
    const r = objectArg(p, file, depth, seen, `${p && ts.isPropertyAssignment(p) ? p.name.getText() : "?"} at ${at(e, file)}`);
    if (r && r.length) return r.some(x => x.when === "during") ? { when: "during", why: `${what} → ${r.find(x => x.when === "during").why}` } : r.every(x => x.when === "later") ? { when: "later", why: `${what} → ${r[0].why}` } : { when: "unknown", why: `${what} → ${r.find(x => x.when === "unknown").why}` };
    return { when: "unknown", why: `${what}, in a function it cannot place` };
  }

  // ---- exports -------------------------------------------------------------------------------------------------
  const out = new Map();
  function report(v, depth = 0) {
    if (!v) return null;
    const fnv = v.node && isFn(v.node) ? v : null;
    const s = fnv ? summary(fnv) : null;
    const r = { identity: v.node ?? null, reads: [], provides: [], setup: [], throws: [], opaque: 0, async: null, callbacks: new Map(), members: new Map(), partial: false };
    if (s) {
      nameContexts([...(load(entry)?.exports.keys() ?? [])]);
      const shown = info => info.exportedAs ?? info.binding;
      const seenCtx = new Set();
      for (const x of s.reads) {
        if (seenCtx.has(x.ctx)) continue;
        seenCtx.add(x.ctx);
        const info = x.info;
        // a row says uses(x) only where the code itself treats a missing provider as an error (a throw or a warning
        // guarding the read); an unguarded read may be optional (a nested layer looks for an outer one)
        const strict = !!x.guard;
        const how = x.guard ? `${x.guard.kind === "throws" ? "throws" : "warns"} without a provider (${x.guard.at}${x.guard.by ? `, in ${x.guard.by}` : ""})` : info.hasDefault ? "the context has a default value" : "unguarded, with no default value";
        r.reads.push({ node: x.ctx, info, strict, why: `reads ${shown(info)} (useContext at ${x.at}${x.chain.length ? ` via ${x.chain.slice(0, 3).join(" → ")}${x.chain.length > 3 ? " → …" : ""}` : ""}); ${how}` });
      }
      for (const x of s.provides) if (x.wraps && x.value) r.provides.push({ node: x.ctx, info: x.info, why: `renders ${shown(x.info)} with a value around its children (${x.via ? `in ${x.via}, ` : ""}${x.at})` });
      // around what it renders itself, not its children (a router's provider around the routes it renders)
      for (const x of s.provides) if (!x.wraps && x.value) r.provides.push({ node: x.ctx, info: x.info, inside: true, why: `renders ${shown(x.info)} with a value around ${x.around ?? "what it renders"}, not around its children (${x.via ? `in ${x.via}, ` : ""}${x.at})` });
      r.setup = s.setup;
      r.throws = s.throws.filter(x => !/rethrows/.test(x.cls));
      r.opaque = s.opaque.size;
      r.async = s.async;
      r.partial = s.partial;
      // callbacks: a component's function-valued props, a function's parameters and their fields
      const ps = fnv.node.parameters;
      const fields = new Set();
      const v2 = n => { if ((ts.isPropertyAccessExpression(n)) && ts.isIdentifier(n.expression)) fields.add(`${n.expression.text}.${n.name.text}`); n.forEachChild(v2); };
      if (fnv.node.body) v2(fnv.node.body);
      r.timing = (index, field) => callbackTiming(fnv, index, field ?? null);
      r.params = ps.map(p => ts.isIdentifier(p.name) ? p.name.text : null);
    }
    for (const p of [...(v.object ? [v] : []), ...(v.parts ?? [])]) for (const prop of p.object.properties) {
      const n = prop.name && (ts.isIdentifier(prop.name) || ts.isStringLiteral(prop.name)) ? prop.name.text : null;
      if (n && /^[A-Z]/.test(n) && depth < 1) r.members.set(n, report(member(v, n), depth + 1));
    }
    return r;
  }
  function forExport(name) {
    if (out.has(name)) return out.get(name);
    const v = exported(entry, name);
    const r = report(v);
    out.set(name, r);
    return r;
  }

  // name each context as rx-declare and the run pass do: by its export (`QueryClientContext` → queryClient), else by
  // its binding (`DialogContext` → dialog)
  const contexts = new Map();
  const ident = s => s.replace(/(ContextObj|Context|Ctx)$/, "").replace(/^[^A-Za-z_$]+/, "").replace(/^./, c => c.toLowerCase()) || "context";
  function nameContexts(names) {
    const rec = load(entry);
    const exportedCtx = new Map();
    for (const n of names) { const v = exported(entry, n); if (v?.ctx) exportedCtx.set(v.ctx, n); }
    for (const [node, info] of ctxNames) {
      info.exportedAs = exportedCtx.get(node) ?? null;
      info.name = ident(info.exportedAs ?? info.binding);
      contexts.set(info.name, { why: `${info.exportedAs ? `exported as ${info.exportedAs}` : `${info.binding}, not exported`} (createContext at ${info.at}${info.hasDefault ? ", with a default value" : ""})` });
    }
    void rec;
  }

  /** The evidence for export `name`, in the shape src/declare.js reads: contexts by name, callbacks by prop or
   *  parameter (`opts.onSuccess`), members of a compound object. */
  function shaped(name, rep, sigParams) {
    if (!rep) return null;
    const ctxName = r => r.info.name ?? ident(r.info.binding);
    const callbacks = new Map();
    const res = {
      // a read of a context with a default value that the module does not export: nothing the app can provide or decide
      reads: rep.reads.map(r => ({ ctx: ctxName(r), strict: r.strict, exported: !!r.info.exportedAs, hasDefault: r.info.hasDefault, why: r.why })),
      provides: rep.provides.map(p => ({ ctx: ctxName(p), why: p.why, inside: !!p.inside, exported: !!p.info.exportedAs })),
      setup: rep.setup, throws: rep.throws, opaque: rep.opaque, async: rep.async, partial: rep.partial,
      callbacks, members: new Map(),
      timing: rep.timing, params: rep.params,
    };
    for (const [m, mr] of rep.members) res.members.set(m, shaped(`${name}.${m}`, mr));
    return res;
  }
  const api = {
    entry, notes,
    get files() { return files.size; },
    contexts,
    /** Evidence for an export, with callbacks filled for the props or parameters rx-declare asks about. */
    forExport(name, asks) {
      const rep = forExport(name);
      if (!contexts.size) nameContexts(load(entry) ? [...load(entry).exports.keys()] : []);
      if (ctxNames.size > contexts.size) nameContexts([...(load(entry)?.exports.keys() ?? [])]);
      const r = shaped(name, rep);
      if (r && asks) fill(r, asks);
      return r;
    },
  };
  function fill(r, asks) {
    // asks: [{ key: "onOpenChange", index: 0, field: "onOpenChange" }] or members: { Trigger: [...] }
    for (const a of asks.callbacks ?? []) {
      if (!r.timing) continue;
      const t = r.timing(a.index, a.field);
      r.callbacks.set(a.key, { verdict: t.verdict, why: t.why });
    }
    for (const [m, sub] of Object.entries(asks.members ?? {})) { const mr = r.members.get(m); if (mr) fill(mr, sub); }
  }
  if (load(entry)?.cjs && !load(entry).exports.size) notes.push(`evidence: ${path.basename(entry)} is CommonJS; its exports were not read`);
  Object.defineProperty(api, "capped", { get: () => capped });
  return api;
}

/** The file a browser bundle loads for `spec` from `from`, preferring the `solid` condition (the package's JSX source,
 *  closest to what its authors wrote), then `browser`, `import`, `module`, `default`; never `require`, `node` or a
 *  condition it does not know (a monorepo's source condition names files the package may not ship). */
function implementationOf(spec, from) {
  if (spec.startsWith(".") || path.isAbsolute(spec)) {
    const base = path.resolve(from, spec);
    for (const f of [base, base + ".js", base + ".mjs", base + ".jsx"]) if (fs.statSync(f, { throwIfNoEntry: false })?.isFile()) return f;
    return null;
  }
  const parts = spec.split("/"), name = spec.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
  const sub = "." + spec.slice(name.length);
  for (let dir = path.resolve(from); ; dir = path.dirname(dir)) {
    const pkgDir = path.join(dir, "node_modules", name), pj = path.join(pkgDir, "package.json");
    if (fs.existsSync(pj)) {
      let pkg; try { pkg = JSON.parse(fs.readFileSync(pj, "utf8")); } catch { return null; }
      const ok = f => f && fs.statSync(path.join(pkgDir, f), { throwIfNoEntry: false })?.isFile() ? path.join(pkgDir, f) : null;
      const ORDER = ["solid", "browser", "import", "module", "default"];
      const pick = e => {
        if (typeof e === "string") return /\.d\.[cm]?ts$/.test(e) ? null : ok(e) ? e : null;
        if (Array.isArray(e)) return e.map(pick).find(Boolean) ?? null;
        if (e && typeof e === "object") { for (const k of ORDER) if (k in e) { const r = pick(e[k]); if (r) return r; } }
        return null;
      };
      const ex = pkg.exports;
      const map = ex && typeof ex === "object" && !Array.isArray(ex) && Object.keys(ex).some(k => k.startsWith(".")) ? ex : null;
      let entry = null;
      if (ex === undefined) entry = sub === "." ? (ok(pkg.module) ? pkg.module : ok(pkg.main) ? pkg.main : ok("index.js") ? "index.js" : null) : [sub, sub + ".js", sub + "/index.js"].find(ok) ?? null;
      else if (map) {
        if (sub in map) entry = pick(map[sub]);
        else {
          let best;
          for (const k of Object.keys(map)) { const star = k.indexOf("*"); if (star < 0) continue; const pre = k.slice(0, star), post = k.slice(star + 1); if (sub.startsWith(pre) && sub.endsWith(post) && (best === undefined || pre.length > best.indexOf("*"))) best = k; }
          if (best) { const star = best.indexOf("*"); const mid = sub.slice(star, sub.length - (best.length - star - 1)); const t = (function sub2(e) { if (typeof e === "string") return e.split("*").join(mid); if (Array.isArray(e)) return e.map(sub2); if (e && typeof e === "object") return Object.fromEntries(Object.entries(e).map(([k, v]) => [k, sub2(v)])); return e; })(map[best]); entry = pick(t); }
        }
      } else if (sub === ".") entry = pick(ex);
      return entry ? path.join(pkgDir, entry) : null;
    }
    if (path.dirname(dir) === dir) return null;
  }
}

module.exports = { analyze, implementationOf };
