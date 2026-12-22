const leaf = `import { later } from "./host.js"
export source count := 0
export action bump() { count := count + 1 }
export source kept: (() => number)[] := []
export action register(read: () => number) { kept := [...kept, read] }
export action invoke(f: () => void) { f() }
export fn apply(f: () => void) => f()
export fn defer(f: () => void) => () => f()
export fn wrap(f: () => void) => () => apply(f)
export fn defer2(f: () => void) => defer(f)
export fn curry(f: () => void) => () => () => f()
export fn mkRec(f: () => void) => ({ run: () => f(), skip: () => 0 })
export fn deferIgnore(f: () => void) => () => 0
export fn keepVia(reg: (read: () => number) => void, read: () => number) => () => reg(read)
export d0 = defer(bump)
export fn defer3(f: (g: () => void) => void, g: () => void) => () => f(g)
export action ignore(f: () => void) { }
export action act(f: () => void) { defer(f)() }
export action act2(f: () => void) { let d = defer(f) }
export action act3(f: () => void) { let d = defer(f); let o = { d }; o.d() }
export fn h(f: () => void) => defer(f)()
export fn h2(f: () => void) => defer(f)
export fn pick(f: () => void, flag: boolean) => flag ? () => f() : () => 0
export fn rec(f: () => void, n: number) => n > 0 ? rec(f, n - 1) : () => f()
export fn mkRec2(f: () => void) => ({ mk: () => () => f() })
export action handed(f: () => void) { later(f) }
`;
const names = ["count", "bump", "kept", "register", "invoke", "apply", "defer", "wrap", "defer2", "curry", "mkRec", "deferIgnore", "keepVia", "d0", "defer3", "ignore", "act", "act2", "act3", "h", "h2", "pick", "rec", "mkRec2", "handed"];
const files = { "host.d.rx": "export fn later(f: handler () => void): void" };
const loop = s => `effect (count) { if ($0 < 4) { ${s} } }\n<p>{count}</p>`;
const region = s => `source show := true\nsource answer := 0\n<div>{if show { source n := 7\n<button onClick={() => { ${s} }}>keep</button> }}<button onClick={() => { show := false }}>close</button><button onClick={() => { answer := kept[0]() }}>read</button><b>{answer}</b></div>`;
const W = ["EFFECT_WRITES_OWN_SOURCE"], K = ["REGION_ESCAPE"];
const out = [];
const add = (id, body, want) => out.push({ id, leaf, body, want, names, files });
for (const s of ["defer(bump)()", "let d = defer(bump); d()", "let d = defer(bump); let e = d; e()", "wrap(bump)()", "defer2(bump)()", "defer(defer(bump))()",
  "curry(bump)()()", "mkRec(bump).run()", "let r = mkRec(bump); r.run()", "d0()", "let d = defer(bump); invoke(d)", "apply(defer(bump))",
  "[defer(bump)].forEach(f => f())", "defer(defer(bump))()()", "defer(() => bump())()", "defer(() => apply(bump))()", "apply(() => defer(bump)())",
  "let d = defer(bump); apply(() => d())", "({ k: defer(bump) }).k()", "invoke(defer(bump))", "defer3(invoke, bump)()", "let d = defer3(invoke, bump); d()", "let g = defer; g(bump)()"])
  add("feedback " + s, loop(s), W);
for (const s of ["defer(bump)", "let d = defer(bump)", "defer(() => 0)()", "later(defer(bump))", "deferIgnore(bump)()", "curry(bump)()", "mkRec(bump).skip()",
  "let d = defer(bump); later(d)", "let d = defer(bump); let e = () => d()", "wrap(() => 0)()", "defer3(ignore, bump)()", "defer3(invoke, () => 0)()", "act2(bump)", "h2(bump)", "mkRec2(bump).mk()", "handed(defer(bump))", "let d = defer(bump); let o = { d }"])
  add("control " + s, loop(s), []);
for (const s of ["keepVia(register, () => n)()", "let r = keepVia(register, () => n); r()"]) add("retain " + s, region(s), K);
for (const s of ["keepVia(register, () => 9)()"]) add("retain-control " + s, region(s), []);
// existing O-4a: a fn whose answer holds its argument keeps it (the answer may be kept), called or not
add("retain uncalled keepVia(register, () => n)", region("keepVia(register, () => n)"), K);
add("cleanup return defer(bump)", "effect (count) { return defer(bump) }\n<p>{count}</p>", W);
add("cleanup return let d", "effect (count) { let d = defer(bump); return d }\n<p>{count}</p>", W);
add("cleanup control return defer(() => 0)", "effect (count) { return defer(() => 0) }\n<p>{count}</p>", []);
export default out;
