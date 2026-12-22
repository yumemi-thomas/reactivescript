// Static evidence is recomputed for each check. Never import a host or probe.
// Check local ESM and exact named forwarding to installed ESM exports.
const fs = require("node:fs");
const path = require("node:path");
const ts = require("./native.js").backend();
const { fileURLToPath, pathToFileURL } = require("node:url");
const { jsOf } = require("./beside.js");

const K = ts.SyntaxKind;
const isStringLiteralLike = n => ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n);
const has = (node, kind) => node.modifiers?.some(m => m.kind === kind);
const relative = spec => /^\.{1,2}\//.test(spec);
const source = file => require("./native.js").parse(file, fs.readFileSync(file, "utf8"), ts.ScriptKind.JS);
const unknown = reason => ({ reason });
const literal = node => isStringLiteralLike(node) ? "string" : ts.isNumericLiteral(node) ? "number"
  : [K.TrueKeyword, K.FalseKeyword].includes(node.kind) ? "boolean" : node.kind === K.NullKeyword ? "null" : undefined;

// ESM relative specifiers are URLs. The query and fragment distinguish
// instances of a module, not the source file behind those instances.
function esmPath(file, spec) {
  try {
    const target = fileURLToPath(new URL(spec, pathToFileURL(file)));
    return target.includes("\0") ? undefined : target;
  } catch {
    return undefined; // malformed percent escape or encoded path separator
  }
}

// Literal require() paths are filenames, not URLs. Check the ordinary
// CommonJS file candidates afresh on each audit, without a loader cache.
function requirePath(dir, spec) {
  const base = path.resolve(dir, spec);
  if (base.includes("\0")) return;
  for (const suffix of ["", ".js", ".json", ".node"]) {
    if (fs.statSync(base + suffix, { throwIfNoEntry: false })?.isFile()) return base + suffix;
  }
  return base;
}

// Hash local transitive inputs for recorded runtime probes, including re-exports.
// Package boundaries use the installed version, like explicit declaration pins.
function dependencyInputs(roots, dir, hash) {
  const inputs = {}, seen = new Set();
  dir = fs.realpathSync(dir);
  function visit(file) {
    const real = fs.realpathSync(file);
    if (seen.has(real)) return;
    seen.add(real);
    const sf = source(real);
    function walk(n) {
      const spec = ts.isImportDeclaration(n) || ts.isExportDeclaration(n) ? n.moduleSpecifier
        : ts.isCallExpression(n) && (n.expression.kind === K.ImportKeyword ||
          ts.isIdentifier(n.expression) && n.expression.text === "require") ? n.arguments[0] : null;
      if (spec && isStringLiteralLike(spec)) {
        const name = spec.text;
        const from = path.dirname(real);
        if (relative(name)) {
          const cjs = ts.isCallExpression(n) && ts.isIdentifier(n.expression);
          const dep = cjs ? requirePath(from, name) : esmPath(real, name);
          if (!dep) return;
          const key = "dependency " + path.relative(dir, dep).split(path.sep).join("/");
          if (fs.statSync(dep, { throwIfNoEntry: false })?.isFile()) {
            inputs[key] = hash(fs.readFileSync(dep));
            if (/\.[cm]?[jt]sx?$/.test(dep) || !path.extname(dep)) visit(dep);
          } else inputs[key] = "missing";
        } else if (/^(@[\w.-]+\/)?[\w.-]+(\/|$)/.test(name)) {
          const pkg = name.split("/").slice(0, name.startsWith("@") ? 2 : 1).join("/");
          const origin = path.relative(dir, from).split(path.sep).join("/") || ".";
          inputs[`dependency ${pkg} from ${origin}`] = require("./versions.js").installed(pkg, from) ?? "not installed";
        }
      }
      n.forEachChild(walk);
    }
    walk(sf);
  }
  for (const file of roots) if (file) visit(file);
  return inputs;
}

function index(file) {
  if (!/\.m?js$/.test(file) || !fs.statSync(file, { throwIfNoEntry: false })?.isFile()) return unknown("no adjacent JavaScript ESM source");
  file = fs.realpathSync(file);
  const sf = source(file);
  if (sf.flags & ts.NodeFlags.ThisNodeOrAnySubNodesHasError) return unknown("JavaScript parse error");
  if (!ts.isExternalModule(sf)) return unknown("no explicit ESM exports");
  const locals = new Map(), exports = new Map(), writes = new Set();
  let star = false, dynamic = false;
  function put(map, key, value) {
    map.set(key, map.has(key) ? unknown("ambiguous binding " + key) : value);
  }
  function scan(n) {
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === "eval") dynamic = true;
    const lhs = ts.isBinaryExpression(n) && n.operatorToken.kind >= K.FirstAssignment && n.operatorToken.kind <= K.LastAssignment ? n.left
      : (ts.isPrefixUnaryExpression(n) || ts.isPostfixUnaryExpression(n)) && [K.PlusPlusToken, K.MinusMinusToken].includes(n.operator) ? n.operand
      : ts.isForInStatement(n) || ts.isForOfStatement(n) ? n.initializer : null;
    if (lhs) {
      function mark(x) { if (ts.isIdentifier(x)) writes.add(x.text); else x.forEachChild(mark); }
      mark(lhs);
    }
    n.forEachChild(scan);
  }
  scan(sf);
  for (const s of sf.statements) {
    if (s.isTypeOnly || s.importClause?.isTypeOnly || has(s, K.DeclareKeyword)) continue;
    const exported = has(s, K.ExportKeyword);
    function bind(name, value) {
      if (ts.isIdentifier(name)) {
        put(locals, name.text, value);
        if (exported) put(exports, has(s, K.DefaultKeyword) ? "default" : name.text, { local: name.text });
      } else for (const item of name.elements) if (item.name) bind(item.name, unknown("destructured binding"));
    }
    // `const { floor, round: r } = Math`: each name is the realm's own function, if the namespace is not bound here
    function bindIntrinsics(pattern, ns) {
      for (const item of pattern.elements) {
        const key = item.propertyName ?? item.name;
        if (!ts.isIdentifier(item.name) || item.dotDotDotToken || item.initializer || !ts.isIdentifier(key) || !INTRINSICS[ns + "." + key.text])
          bind(item.name, unknown("destructured binding"));
        else bind(item.name, { intrinsic: ns + "." + key.text, ns });
      }
    }
    if (ts.isFunctionDeclaration(s) && s.name) bind(s.name, { node: s });
    else if (ts.isClassDeclaration(s) && s.name) bind(s.name, unknown("class requires runtime evidence"));
    else if (ts.isVariableStatement(s)) {
      for (const d of s.declarationList.declarations) {
        const isConst = s.declarationList.flags & ts.NodeFlags.Const;
        if (isConst && ts.isObjectBindingPattern(d.name) && d.initializer && ts.isIdentifier(d.initializer) && NAMESPACES.has(d.initializer.text)) bindIntrinsics(d.name, d.initializer.text);
        else if (isConst && ts.isIdentifier(d.name) && d.initializer && ts.isPropertyAccessExpression(d.initializer) && !d.initializer.questionDotToken &&
            ts.isIdentifier(d.initializer.expression) && INTRINSICS[d.initializer.expression.text + "." + d.initializer.name.text])
          bind(d.name, { intrinsic: d.initializer.expression.text + "." + d.initializer.name.text, ns: d.initializer.expression.text });
        else bind(d.name, isConst && d.initializer ? { node: d.initializer } : { reason: "mutable binding", initialized: !!d.initializer });
      }
    } else if (ts.isImportDeclaration(s) && s.importClause) {
      const { name, namedBindings } = s.importClause;
      if (name) bind(name, { from: s.moduleSpecifier.text, name: "default" });
      if (namedBindings && ts.isNamedImports(namedBindings)) {
        for (const e of namedBindings.elements) if (!e.isTypeOnly) bind(e.name, { from: s.moduleSpecifier.text, name: (e.propertyName ?? e.name).text });
      } else if (namedBindings) bind(namedBindings.name, unknown("namespace import"));
    } else if (ts.isExportDeclaration(s)) {
      if (!s.exportClause) star = true;
      else if (ts.isNamedExports(s.exportClause)) for (const e of s.exportClause.elements) {
        if (e.isTypeOnly) continue;
        const name = (e.propertyName ?? e.name).text;
        put(exports, e.name.text, s.moduleSpecifier ? { from: s.moduleSpecifier.text, name } : { local: name });
      } else put(exports, s.exportClause.name.text, unknown("namespace export"));
    } else if (ts.isExportAssignment(s)) put(exports, "default", { node: s.expression });
    else if (exported && has(s, K.DefaultKeyword)) put(exports, "default", unknown("anonymous default export"));
  }
  return { file, locals, exports, writes, star, dynamic };
}

function graph() {
  const modules = new Map();
  const packages = require("./package-entry.js").packageEntries();
  function moduleAt(file) {
    if (!modules.has(file)) modules.set(file, index(file));
    return modules.get(file);
  }

  // A typeof import declaration identifies exactly which live binding to
  // follow. A value copied into a new local or returned by a wrapper is not
  // named forwarding. Stop at the installed declaration, never infer purity.
  function forwarded(host, name, spec, symbol) {
    let file = host, local = false, root;
    const seen = new Set();
    while (seen.size < 64) {
      const key = JSON.stringify([file, name, local]);
      if (seen.has(key)) return unknown("cyclic package forwarding");
      seen.add(key);
      const m = moduleAt(file);
      if (m.reason) return m;
      const e = (local ? m.locals : m.exports).get(name);
      if (!e) return local || m.star ? unknown("unresolved binding " + name) : { mismatch: "missing named export " + name + " in " + (root ? spec : path.basename(file)) };
      if (local && (m.dynamic || m.writes.has(name))) return unknown("possible reassignment of " + name);
      if (e.local !== undefined) {
        name = e.local;
        local = true;
        continue;
      }
      if (e.from === undefined) {
        if (root && local && (e.initialized || e.node)) return { binding: spec + "." + symbol };
        return unknown(e.reason ?? "no direct named forwarding to " + spec);
      }
      local = false;
      name = e.name;
      if (relative(e.from)) {
        const next = root ? packages.relative(root, file, e.from) : esmPath(m.file, e.from);
        if (!next) return unknown("unsupported package-relative import " + e.from);
        file = next;
      } else {
        if (root || e.from !== spec || name !== symbol) return unknown("forwarding differs from declared package binding " + spec + "." + symbol);
        const target = packages.entry(m.file, spec);
        if (!target || (file !== host && packages.entry(host, spec)?.file !== target.file))
          return unknown("no single explicit ESM entry for " + spec);
        ({ file, root } = target);
      }
    }
    return unknown("deep package forwarding chain");
  }
  function resolve(file, name, local = false, seen = new Set()) {
    const key = JSON.stringify([file, name, local]);
    if (seen.has(key) || seen.size > 64) return unknown("cyclic or deep forwarding chain");
    seen.add(key);
    const m = moduleAt(file);
    if (m.reason) return m;
    const entry = (local ? m.locals : m.exports).get(name);
    if (!entry) return local || m.star ? unknown("unresolved binding " + name) : { mismatch: "missing named export " + name };
    if (entry.reason) return entry;
    if (local && (m.dynamic || m.writes.has(name))) return unknown("possible reassignment of " + name);
    if (entry.from !== undefined) {
      if (!relative(entry.from)) return unknown("external binding from " + entry.from);
      const next = esmPath(m.file, entry.from);
      return next ? resolve(next, entry.name, false, seen) : unknown("invalid relative import " + entry.from);
    }
    if (entry.local !== undefined) return resolve(file, entry.local, true, seen);
    if (entry.intrinsic) return m.locals.has(entry.ns) || m.writes.has(entry.ns) || m.dynamic ? unknown("namespace " + entry.ns + " is bound or written in " + path.basename(m.file)) : { file: m.file, intrinsic: entry.intrinsic };
    if (ts.isIdentifier(entry.node)) return resolve(file, entry.node.text, true, seen);
    return { file: m.file, node: entry.node };
  }
  return { resolve, forwarded };
}

const callable = n => ts.isFunctionDeclaration(n) || ts.isArrowFunction(n) || ts.isFunctionExpression(n);
// The realm's own functions whose answer is exactly specified (ECMA-262: no implementation-approximated result, no
// locale, no clock or randomness) and that run no user code when every argument has the listed primitive type
// (`undefined` stands for an optional argument left out; "*" accepts any value, the function reads no property of it).
// A name is the intrinsic only where the module neither binds nor writes it.
const N = ["number"], S = ["string"], ANY = ["*"], PRIM = ["string", "number", "boolean", "null"];
const takes = (params, result, rest) => ({ params, result, rest });
const INTRINSICS = {
  ...Object.fromEntries(["abs", "ceil", "floor", "round", "trunc", "sign", "sqrt", "fround", "clz32"].map(m => ["Math." + m, takes([N], "number")])),
  "Math.min": takes([], "number", N), "Math.max": takes([], "number", N), "Math.imul": takes([N, N], "number"),
  ...Object.fromEntries(["isFinite", "isInteger", "isNaN", "isSafeInteger"].map(m => ["Number." + m, takes([ANY], "boolean")])),
  "Number.parseFloat": takes([S], "number"), "Number.parseInt": takes([S, [...N, "undefined"]], "number"),
  "Array.isArray": takes([ANY], "boolean"),
};
const GLOBALS = {
  parseFloat: takes([S], "number"), parseInt: takes([S, [...N, "undefined"]], "number"), isNaN: takes([N], "boolean"), isFinite: takes([N], "boolean"),
  String: takes([PRIM], "string"), Number: takes([PRIM], "number"), Boolean: takes([ANY], "boolean"),
};
const NAMESPACES = new Set(["Math", "Number", "Array"]);
const OPT_N = [...N, "undefined"], OPT_S = [...S, "undefined"];
const METHODS = {
  string: {
    ...Object.fromEntries(["toLowerCase", "toUpperCase", "trim", "trimStart", "trimEnd"].map(m => [m, takes([], "string")])),
    slice: takes([OPT_N, OPT_N], "string"), substring: takes([OPT_N, OPT_N], "string"), charAt: takes([OPT_N], "string"), repeat: takes([N], "string"),
    padStart: takes([N, OPT_S], "string"), padEnd: takes([N, OPT_S], "string"), concat: takes([], "string", PRIM),
    startsWith: takes([S, OPT_N], "boolean"), endsWith: takes([S, OPT_N], "boolean"), includes: takes([S, OPT_N], "boolean"),
    indexOf: takes([S, OPT_N], "number"), lastIndexOf: takes([S, OPT_N], "number"), charCodeAt: takes([OPT_N], "number"),
  },
  number: { toFixed: takes([OPT_N], "string"), toString: takes([], "string") },
};
// whether an intrinsic accepts these argument types (missing ones are `undefined`)
function admits(spec, types) {
  if (!spec.rest && types.length > spec.params.length) return false;
  const want = i => spec.params[i] ?? spec.rest;
  return [...types, ...spec.params.slice(types.length).map(() => "undefined")].every((t, i) => { const w = want(i); return !!w && (w.includes("*") || w.includes(t)); });
}
const primitive = new Set(["string", "number", "boolean", "null"]);
const environment = new Set(["window", "document", "navigator", "location", "globalThis", "process", "self"]);
const comparisons = new Set([K.EqualsEqualsEqualsToken, K.ExclamationEqualsEqualsToken]);
const math = new Set([K.PlusToken, K.MinusToken, K.AsteriskToken, K.SlashToken, K.PercentToken, K.AsteriskAsteriskToken,
  K.LessThanLessThanToken, K.GreaterThanGreaterThanToken, K.GreaterThanGreaterThanGreaterThanToken, K.BarToken, K.AmpersandToken, K.CaretToken]);
const order = new Set([K.LessThanToken, K.GreaterThanToken, K.LessThanEqualsToken, K.GreaterThanEqualsToken]);

// Numeric operators can invoke user code on objects. Admit them only on
// known numbers, propagating argument types through direct local calls.
function signature(text) {
  const types = { [K.NumberKeyword]: "number", [K.StringKeyword]: "string", [K.BooleanKeyword]: "boolean" };
  const sf = require("./native.js").parse("row.ts", text.replace(/^export (?:pure )?fn /, "declare function "));
  const stmt = sf.statements[0];
  if (sf.flags & ts.NodeFlags.ThisNodeOrAnySubNodesHasError || !stmt) return {};
  if (ts.isVariableStatement(stmt)) return { result: types[stmt.declarationList.declarations[0]?.type?.kind] };
  if (!ts.isFunctionDeclaration(stmt)) return {};
  return {
    result: types[stmt.type?.kind],
    args: stmt.parameters.map(p => !p.questionToken && !p.dotDotDotToken && types[p.type?.kind] || "unknown"),
    // each way a caller may fill the parameters: the required ones, then each optional one in turn
    arities: stmt.parameters.some(p => p.dotDotDotToken) ? undefined : (() => {
      const all = stmt.parameters.map(p => types[p.type?.kind] || "unknown");
      const required = stmt.parameters.findIndex(p => p.questionToken);
      return all.slice(required < 0 ? all.length : required).map((_, i, rest) => all.slice(0, all.length - rest.length + i + 1)).concat([all.slice(0, required < 0 ? all.length : required)]);
    })(),
  };
}

// The realm's constant values: non-writable, non-configurable properties of the global object, so no module can
// change them; a name is the constant only where the module does not bind it.
const CONSTANTS = { Infinity: "number", NaN: "number", undefined: "undefined" };
// `outer`: the bindings of the function a closure is written in (its parameters and consts, none of them reassignable
// in a body this accepts), read by the closure as captured values.
function pure(binding, resolve, args, stack = new Set(), budget = { remaining: 256 }, outer = undefined) {
  if (--budget.remaining < 0) return unknown("call graph exceeds analysis limit");
  const { node: fn, file } = binding;
  if (stack.has(fn) || stack.size > 24) return unknown("recursive or deep call graph");
  if (!fn.body || fn.asteriskToken || has(fn, K.AsyncKeyword)) return unknown("async, generator or missing body");
  const env = new Map();
  for (const [i, p] of fn.parameters.entries()) {
    if (!ts.isIdentifier(p.name) || p.initializer || p.dotDotDotToken || env.has(p.name.text)) return unknown("complex parameters");
    env.set(p.name.text, args[i] ?? "unknown");
  }
  function expression(n) {
    if (ts.isParenthesizedExpression(n)) return expression(n.expression);
    const type = literal(n);
    if (type) return { type };
    if (ts.isIdentifier(n)) {
      if (n.text === "arguments" || n.text === fn.name?.text) return unknown("implicit or recursive binding");
      if (env.has(n.text)) return env.get(n.text) ? { type: env.get(n.text) } : unknown("read before initialization of " + n.text);
      if (outer?.has(n.text)) return outer.get(n.text) ? { type: outer.get(n.text) } : unknown("read before initialization of " + n.text);
      const b = resolve(file, n.text, true);
      if (CONSTANTS[n.text] && b.reason === "unresolved binding " + n.text) return { type: CONSTANTS[n.text] };
      if (environment.has(n.text) && b.reason === "unresolved binding " + n.text) {
        const line = n.getSourceFile().getLineAndCharacterOfPosition(n.getStart()).line + 1;
        return unknown(path.basename(file) + ":" + line + ": " + n.text +
          " may differ between server and browser. Use a client question for browser-only data");
      }
      return b.node && literal(b.node) ? { type: literal(b.node) } : unknown("non-literal capture " + n.text);
    }
    // Creating plain data runs its value expressions. Computed names,
    // spreads, accessors and methods require separate evidence.
    if (ts.isArrayLiteralExpression(n) || ts.isObjectLiteralExpression(n)) {
      const values = [];
      if (ts.isArrayLiteralExpression(n)) {
        for (const item of n.elements) {
          if (ts.isSpreadElement(item)) return unknown("array spread may invoke an iterator");
          if (!ts.isOmittedExpression(item)) values.push(item);
        }
      } else for (const prop of n.properties) {
        if (!(ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop)) ||
            ts.isComputedPropertyName(prop.name) || prop.name.text === "__proto__" || prop.objectAssignmentInitializer)
          return unknown("only plain data properties are checked");
        values.push(ts.isShorthandPropertyAssignment(prop) ? prop.name : prop.initializer);
      }
      for (const value of values) {
        const v = expression(value);
        if (!v.type) return v;
      }
      return { type: "object" };
    }
    // A closure is a value: creating one runs nothing. What calling it does is checked here too, with its parameters
    // unknown and its captures as typed above, since a `pure` row's result may be called as a pure function.
    if (ts.isArrowFunction(n) || ts.isFunctionExpression(n)) {
      const captured = new Map([...(outer ?? []), ...env]);
      const inner = pure({ node: n, file }, resolve, [], new Set(stack).add(fn), budget, captured);
      if (inner.mismatch) return unknown("closure writes: " + inner.mismatch);
      return inner.type ? { type: "function" } : unknown("closure → " + inner.reason);
    }
    if (ts.isTemplateExpression(n)) {
      for (const part of n.templateSpans) {
        const v = expression(part.expression);
        if (!v.type) return v;
        if (!primitive.has(v.type)) return unknown("template coercion may run user code");
      }
      return { type: "string" };
    }
    if (ts.isTypeOfExpression(n) || ts.isPrefixUnaryExpression(n)) {
      const v = expression(n.expression ?? n.operand);
      if (!v.type) return v;
      if (ts.isTypeOfExpression(n)) return { type: "string" };
      if (n.operator === K.ExclamationToken) return { type: "boolean" };
      if ([K.MinusToken, K.PlusToken].includes(n.operator) && v.type === "number") return v;
    }
    if (ts.isBinaryExpression(n)) {
      const op = n.operatorToken.kind;
      const l = expression(n.left), r = expression(n.right);
      if (!l.type) return l;
      if (!r.type) return r;
      if ([K.AmpersandAmpersandToken, K.BarBarToken, K.QuestionQuestionToken].includes(op))
        return { type: l.type === r.type ? l.type : "unknown" };
      if (op === K.PlusToken && (l.type === "string" || r.type === "string") && primitive.has(l.type) && primitive.has(r.type))
        return { type: "string" };
      if (comparisons.has(op)) return { type: "boolean" };
      if (l.type === "number" && r.type === "number") {
        if (math.has(op)) return { type: "number" };
        if (order.has(op)) return { type: "boolean" };
      }
      return unknown("operator may coerce, write or run user code");
    }
    if (ts.isConditionalExpression(n)) {
      const cond = expression(n.condition), a = expression(n.whenTrue), b = expression(n.whenFalse);
      return !cond.type ? cond : !a.type ? a : !b.type ? b : { type: a.type === b.type ? a.type : "unknown" };
    }
    // `Array.from({ length: n }, (v, i) => …)`: the array-like is a fresh plain object whose one property is a number,
    // so reading it runs nothing, and the mapper is called with `undefined` and each index; it is checked with those.
    // The answer is a fresh array of the mapper's answers. `Array` must be the realm's own here.
    if (ts.isCallExpression(n) && !n.questionDotToken && ts.isPropertyAccessExpression(n.expression) && ts.isIdentifier(n.expression.expression) &&
        n.expression.expression.text === "Array" && n.expression.name.text === "from" && !env.has("Array") && !outer?.has("Array") &&
        n.arguments.length === 2 && ts.isObjectLiteralExpression(n.arguments[0]) && n.arguments[0].properties.length === 1 &&
        ts.isPropertyAssignment(n.arguments[0].properties[0]) && ts.isIdentifier(n.arguments[0].properties[0].name) &&
        n.arguments[0].properties[0].name.text === "length" && (ts.isArrowFunction(n.arguments[1]) || ts.isFunctionExpression(n.arguments[1]))) {
      if (resolve(file, "Array", true).reason !== "unresolved binding Array") return unknown("namespace Array is bound here");
      const length = expression(n.arguments[0].properties[0].initializer);
      if (!length.type) return length;
      if (length.type !== "number") return unknown("Array.from length may run user code");
      const mapper = pure({ node: n.arguments[1], file }, resolve, ["undefined", "number"], new Set(stack).add(fn), budget, new Map([...(outer ?? []), ...env]));
      if (mapper.mismatch) return unknown("Array.from mapper writes: " + mapper.mismatch);
      return mapper.type ? { type: "object" } : unknown("Array.from mapper → " + mapper.reason);
    }
    if (ts.isCallExpression(n) && !n.questionDotToken && (ts.isIdentifier(n.expression) || ts.isPropertyAccessExpression(n.expression) && !n.expression.questionDotToken)) {
      const callee = n.expression;
      const types = [];
      for (const arg of n.arguments) {
        if (ts.isSpreadElement(arg)) return unknown("spread argument");
        const v = expression(arg);
        if (!v.type) return v;
        types.push(v.type);
      }
      const intrinsic = (name, spec) => spec && admits(spec, types) ? { type: spec.result } : unknown("intrinsic " + name + " on " + (types.join(", ") || "no arguments"));
      if (ts.isIdentifier(callee) && GLOBALS[callee.text] && !env.has(callee.text) && !outer?.has(callee.text) && resolve(file, callee.text, true).reason === "unresolved binding " + callee.text)
        return intrinsic(callee.text, GLOBALS[callee.text]);
      if (ts.isPropertyAccessExpression(callee)) {
        const recv = callee.expression, m = callee.name.text;
        if (ts.isIdentifier(recv) && NAMESPACES.has(recv.text) && !env.has(recv.text) && !outer?.has(recv.text)) {
          if (resolve(file, recv.text, true).reason !== "unresolved binding " + recv.text) return unknown("namespace " + recv.text + " is bound here");
          return intrinsic(recv.text + "." + m, INTRINSICS[recv.text + "." + m]);
        }
        // a fresh regular expression without `g` or `y` keeps no state between calls
        if (ts.isRegularExpressionLiteral(recv) && m === "test") return /\/[a-z]*[gy][a-z]*$/.test(recv.text) ? unknown("stateful regular expression") : intrinsic("RegExp test", takes([S], "boolean"));
        const r = expression(recv);
        if (!r.type) return r;
        return intrinsic(r.type + "." + m, METHODS[r.type]?.[m]);
      }
    }
    if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && !n.questionDotToken) {
      const name = n.expression.text;
      if (env.has(name) || outer?.has(name) || name === "arguments" || fn.name?.text === name) return unknown("callback or recursive call " + name);
      const callee = resolve(file, name, true);
      if (!callee.node || !callable(callee.node)) return unknown(callee.reason ?? "unresolved call " + name);
      const values = [];
      for (const arg of n.arguments) {
        const v = expression(arg);
        if (!v.type) return v;
        values.push(v.type);
      }
      const result = pure(callee, resolve, values, new Set(stack).add(fn), budget);
      if (result.mismatch) return unknown("callee " + name + " may write");
      return result.reason ? unknown(name + " → " + result.reason) : result;
    }
    if (ts.isPropertyAccessExpression(n) || ts.isElementAccessExpression(n)) {
      const key = ts.isPropertyAccessExpression(n) ? n.name.text
        : ts.isStringLiteral(n.argumentExpression) ? n.argumentExpression.text : undefined;
      if (key === "length") {
        const receiver = expression(n.expression);
        if (!receiver.type) return receiver;
        if (receiver.type === "string") return { type: "number" };
      }
      return unknown("property read may invoke a getter or proxy");
    }
    return unknown("unsupported expression " + ts.SyntaxKind[n.kind]);
  }
  const body = fn.body;
  // Only report writes that are unconditional and escape this invocation.
  const first = ts.isBlock(body) ? body.statements[0] : body;
  const expr = first && (ts.isReturnStatement(first) || ts.isExpressionStatement(first)) ? first.expression : first;
  const dest = expr && ts.isBinaryExpression(expr) && expr.operatorToken.kind === K.EqualsToken ? expr.left
    : expr && (ts.isPrefixUnaryExpression(expr) || ts.isPostfixUnaryExpression(expr)) &&
      [K.PlusPlusToken, K.MinusMinusToken].includes(expr.operator) ? expr.operand : null;
  if (dest && ts.isPropertyAccessExpression(dest) && ts.isIdentifier(dest.expression) && env.has(dest.expression.text))
    return { mismatch: "pure function writes to an argument" };
  if (dest && ts.isIdentifier(dest) && !env.has(dest.text) && dest.text !== fn.name?.text &&
      ts.isBlock(body) && body.statements.length === 1)
    return { mismatch: "pure function writes to a captured binding" };
  if (!ts.isBlock(body)) return expression(body);
  const last = body.statements.at(-1);
  if (!last || !ts.isReturnStatement(last) || !last.expression) return unknown("body has no final return");
  // Reserve the entire lexical scope before looking at initializers. Even an
  // unused initializer must be pure, and a later declaration hides an import.
  const steps = [];
  for (const stmt of body.statements.slice(0, -1)) {
    if (ts.isIfStatement(stmt) && !stmt.elseStatement) {
      let branch = stmt.thenStatement;
      if (ts.isBlock(branch) && branch.statements.length === 1) branch = branch.statements[0];
      if (!ts.isReturnStatement(branch) || !branch.expression) return unknown("guard must return a value");
      steps.push({ condition: stmt.expression, answer: branch.expression });
      continue;
    }
    if (!ts.isVariableStatement(stmt) ||
        (stmt.declarationList.flags & ts.NodeFlags.BlockScoped) !== ts.NodeFlags.Const)
      return unknown("only const declarations and return guards may precede the return");
    for (const d of stmt.declarationList.declarations) {
      if (!ts.isIdentifier(d.name) || !d.initializer || env.has(d.name.text)) return unknown("complex local binding");
      env.set(d.name.text, undefined);
      steps.push(d);
    }
  }
  const alternatives = [];
  for (const d of steps) {
    if (d.condition) {
      const test = expression(d.condition);
      if (!test.type) return test;
      const answer = expression(d.answer);
      if (!answer.type) return answer;
      alternatives.push(answer.type);
      continue;
    }
    const value = expression(d.initializer);
    if (!value.type) return value;
    env.set(d.name.text, value.type);
  }
  const result = expression(last.expression);
  if (!result.type || alternatives.every(t => t === result.type)) return result;
  return { type: "unknown" };
}

function inspect(file, rows) {
  const js = file.split(path.sep).includes("rx-types") ? undefined : jsOf(file);
  const { resolve, forwarded } = graph();
  return rows.map(row => {
    const claims = row.obligations ?? [];
    const lifecycle = /\binstantiates\b|\b(?:ref|signal)\s+\w/.test(row.text);
    const needs = claims.filter(x => !["exists", "pure"].includes(x));
    if (lifecycle) needs.push("owner or reactive parameter");
    if (row.kind === "component") needs.push("component rendering");
    if (row.promiseResult || /\bPromise(?:Like)?\s*</.test(row.text)) needs.push("async completion");
    if (row.cleanupResult || /\bVoidFunction\b|\(\s*\)\s*=>\s*void/.test(row.text)) needs.push("callback or cleanup lifetime");
    const risk = needs.length ? "lifecycle" : claims.includes("pure") ? "purity" : "binding";
    const result = (status, reason) => ({ status, reason, risk });
    const skip = reason => result("unverified", reason);
    if (!claims.includes("exists")) return skip("no binding obligation from the compiler");
    if (!js || row.overlay) return skip("package or overlay requires separate evidence");
    const target = row.kind === "const" && risk === "binding" &&
      /^export const [\w$]+\s*:\s*typeof import\((["'])([^"'\\]+)\1\)\.([\w$]+)$/.exec(row.text);
    if (target && !relative(target[2])) {
      const proof = forwarded(js, row.name, target[2], target[3]);
      if (proof.mismatch) return result("mismatch", proof.mismatch);
      if (proof.binding) return result("verified", "named ESM re-export of " + proof.binding + " (existence only)");
      return skip(proof.reason);
    }
    const b = resolve(js, row.name);
    if (b.mismatch) return result("mismatch", b.mismatch);
    if (b.intrinsic) {
      if (needs.length) return skip("requires runtime evidence for " + needs.join(", "));
      if (row.kind !== "fn") return skip("intrinsic exported as a value");
      if (risk === "binding") return result("verified", "the realm's " + b.intrinsic + " (existence only)");
      const declared = signature(row.text);
      const spec = INTRINSICS[b.intrinsic];
      if (!declared.arities || !declared.arities.every(types => admits(spec, types))) return skip("intrinsic " + b.intrinsic + " is not exact on the declared parameters");
      if (declared.result && declared.result !== spec.result) return result("mismatch", `declared ${declared.result} but ${b.intrinsic} produces ${spec.result}`);
      return result("verified", "the realm's " + b.intrinsic + ", exact on the declared parameter types");
    }
    // `export const numeric = Number`: the realm's global function itself, where the module does not bind the name
    const global = /^unresolved binding (\w+)$/.exec(b.reason ?? "")?.[1];
    if (!b.node && global && GLOBALS[global] && row.kind === "fn") {
      if (needs.length) return skip("requires runtime evidence for " + needs.join(", "));
      if (risk === "binding") return result("verified", "the realm's " + global + " (existence only)");
      const declared = signature(row.text);
      const spec = GLOBALS[global];
      if (!declared.arities || !declared.arities.every(types => admits(spec, types))) return skip("global " + global + " is not exact on the declared parameters");
      if (declared.result && declared.result !== spec.result) return result("mismatch", `declared ${declared.result} but ${global} produces ${spec.result}`);
      return result("verified", "the realm's " + global + ", exact on the declared parameter types");
    }
    // `export const infinite = Infinity`: the realm's constant
    if (!b.node && global && CONSTANTS[global] && row.kind === "const") {
      const declared = signature(row.text);
      if (declared.result && declared.result !== CONSTANTS[global]) return result("mismatch", `declared ${declared.result} but ${global} is ${CONSTANTS[global]}`);
      return result("verified", "the realm's constant " + global);
    }
    if (!b.node) return skip(b.reason);
    const n = b.node;
    if (row.kind === "fn" && n && literal(n)) return result("mismatch", "declared function is a literal");
    if (needs.length) return skip("requires runtime evidence for " + needs.join(", "));
    const declared = signature(row.text);
    const check = (actual, what) => declared.result && actual !== "unknown" && actual !== declared.result
      ? result("mismatch", `declared ${declared.result} but implementation produces ${actual}`)
      : result("verified", what);
    if (row.kind === "const" && literal(n)) return check(literal(n), "immutable literal export");
    if (row.kind !== "fn" || !callable(n)) return skip("initializer is not a literal or direct function");
    if (!n.body || n.asteriskToken || has(n, K.AsyncKeyword)) return skip("async, generator or missing implementation");
    if (risk === "binding") return result("verified", "direct function export (existence only)");
    const proof = pure(b, resolve, declared.args ?? []);
    if (proof.mismatch) return result("mismatch", proof.mismatch);
    return proof.type ? check(proof.type, "pure expression and resolved callees") : skip(proof.reason);
  });
}

module.exports = { inspect, dependencyInputs };
