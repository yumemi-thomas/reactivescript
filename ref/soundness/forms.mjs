// Where a function that can reject, a list changed in place and Function.prototype's adapters may stand (2026-12-16;
// spec/14-analysis.md §9): the review's programs that passed both checkers with the promise dropped or a shared list changed,
// and their safe neighbours. `D` a promise nothing handles, `M` a list another reader holds changed, `ok` neither: each
// verdict is what JavaScript does with the program as written. A valid one refused for its form is in
// known-refusals.json's `syntax`. Not here, as neither checker sees it: a list's method named by a value, `src[k](1)`.
const want = { D: "REJECTION_DROPPED", M: "MUTATION_IN_PLACE", ok: "accepted" };

// ---- a handler's statements: records, lists, closures, helpers and JS functions
const handlerApi = `export error Refused
export fn save(name?: string): Promise<void> rejects(Refused)
export fn quiet(name?: string): void
export const roles: string[]
export type Opts = { queryFn: () => Promise<void>; label?: string }
export type Loose = { cb: any }
export fn useQ(o: () => Opts): void
export fn useLoose(o: () => Loose): void
export fn reg(o: Loose): void
export fn opts(o: Opts): void
export fn many(o: { queries: Opts[] }): void
export fn each(fs: (() => Promise<void>)[]): void
export fn rest(...fs: (() => Promise<void>)[]): void
export fn recs(o: Record<string, () => Promise<void>>): void
export fn cbcb(f: (g: () => Promise<void>) => void): void
export fn gen<T>(x: T): T
export fn ctx(): { fill: () => void; sort: () => void; list: string[]; items: () => string[] }`;
const inHandler = (body, decls, top) => `import {save, quiet, roles, useQ, useLoose, reg, opts, many, each, rest, recs, cbcb, gen, ctx} from "./api.js"
${top}
export default component App(props: { items: string[], f?: () => void, g }) {
  source note := ""
  source src := ["z", "a"]
  source cell := { cb: quiet, n: 1 }
  ${decls}
  <button onClick={(e) => { ${body}; note := "y" }}>{note}</button>
}`;
const P = [
 // records
 ["D", "let o = { go: save }; o.go()"], ["D", "let o = { a: { go: save } }; let p = o.a; p.go()"], ["D", "let o = { go: save }; let { go } = o; go()"], ["D", "let o = { go: save }; let p = { ...o }; p.go()"],
 ["ok", "let o = { go: save }; let p = { ...o, go: quiet }; p.go()"], ["D", "let o = { go: save }; reg({ cb: o })"], ["D", "let o = { go: save }; reg(o)"], ["ok", "opts({ queryFn: save })"], ["ok", "let o = { queryFn: save }; opts(o)"], ["ok", "useQ(() => ({ queryFn: save }))"], ["ok", "let o = { queryFn: save }; useQ(() => o)"], ["ok", "useQ(() => ({ queryFn: () => save() }))"],
 ["D", "useLoose(() => ({ cb: save }))"], ["D", "useLoose(() => ({ cb: () => save() }))"], ["D", "gen(save)()"], ["D", "gen({ go: save }).go()"], ["ok", "many({ queries: [\"a\"].map(x => ({ queryFn: () => save(x) })) })"], ["ok", "many({ queries: [{ queryFn: save }] })"], ["ok", "let qs = [\"a\"].map(x => ({ queryFn: () => save(x) })); many({ queries: qs })"],
 ["D", "let qs = [\"a\"].map(x => ({ queryFn: () => save(x) })); qs[0].queryFn()"], ["D", "let qs = [\"a\"].map(x => ({ go: () => save(x) })); qs.forEach(q => { q.go() })"], ["D", "let qs = [\"a\"].map(x => ({ go: () => save(x) })); qs.forEach(q => q.go())"], ["D", "let qs = [\"a\"].map(x => ({ go: () => save(x) })); for (const q of qs) { q.go() }"], ["D", "let qs = [\"a\"].map(x => ({ go: () => save(x) })); qs.map(q => q.go)[0]()"], ["D", "let qs = [\"a\"].map(x => ({ go: () => save(x) })); qs.slice().reverse()[0].go()"],
 ["D", "let qs = [\"a\"].map(x => ({ go: () => save(x) })); qs.concat(qs)[1].go()"], ["D", "let qs = [\"a\"].map(x => ({ go: () => save(x) })); qs.find(q => true).go()"], ["D", "let qs = [\"a\"].map(x => ({ go: () => save(x) })); qs.reduce((a, q) => q).go()"], ["D", "let qs = [\"a\"].map(x => ({ go: () => save(x) })); qs.at(0).go()"], ["D", "let qs = [\"a\"].map(x => ({ go: () => save(x) })); [...qs][0].go()"], ["D", "let qs = [\"a\"].map(x => ({ go: () => save(x) })); qs.filter(q => q).pop().go()"],
 ["D", "let o = { go: save }; [o].forEach(p => { p.go() })"], ["D", "let xs = []; let o = { go: save }; xs.push(o); xs[0].go()"], ["D", "let o = { go: save }; let k = \"go\"; o[k]()"], ["D", "cell := { cb: save, n: 1 }; cell.cb()"], ["D", "let o = { cb: save, n: 1 }; cell := o; cell.cb()"], ["D", "cell.cb := () => save; cell.cb()"],
 ["D", "`${{ toString: () => save() }}`"], ["D", "let o = { toString: save }; `${o}`"], ["D", "let o = { ...{ toString: save } }; `${o}`"], ["D", "let f = () => ({ go: save }); f().go()"], ["D", "let f = (x) => ({ go: x }); f(save).go()"], ["D", "let o = { f: (x) => x() }; o.f(save)"], ["D", "let o = { f: (x) => { x() } }; o.f(save)"],
 ["ok", "each([save])"], ["ok", "each([() => save()])"], ["ok", "rest(save, () => save())"], ["ok", "recs({ a: save })"], ["ok", "cbcb(g => { })"], ["D", "save()"], ["D", "quiet(save())"], ["D", "let p = save()"], ["D", "let o = { p: save() }"],
 ["D", "let h = { v: () => save() }; h.v()"], ["ok", "let o = on1(save)", "", "fn on1(f) => ({ run: () => f() })"], ["D", "on1(save).run()", "", "fn on1(f) => ({ run: () => f() })"], ["D", "two(save)", "", "fn one(f) => f()\nfn two(g) => one(g)"], ["D", "two(save)", "", "fn one(f) { f() }\nfn two(g) { one(g) }"], ["D", "two(save)", "", "fn one(f) { [f].forEach(x => { x() }) }\nfn two(g) { one(g) }"], ["D", "st(save)", "", "fn st(f) => ((o) => { o.f() })({ f })"], ["D", "st(save)", "", "fn st(f) => ((g) => { g() })(f)"],
 ["D", "st({ f: save })", "", "fn st(o) => ((f) => { f() })(o.f)"], ["D", "st({ f: save })", "", "fn st(o) { o.f() }"], ["D", "st({ f: save })", "", "fn st(o) => { x: o.f() }"], ["D", "wrap(save)()", "", "fn wrap(f) => (...a) => f(...a)"], ["D", "wrap(save)()", "", "fn wrap(f) => f"], ["D", "on2(save)", "", "fn on2(f) => f && f()"], ["D", "on2(save)", "", "fn on2(f) => f?.()"], ["D", "on2(save)", "", "fn on2(f) { (f ?? quiet)() }"], ["D", "on2(save)", "", "fn on2(f) { (f || quiet)() }"],
 ["ok", "go(save)", "action go(f) { try { await f() } catch (e) { } }"], ["D", "go(save)", "action go(f) { f() }"], ["D", "go(save)", "action go(f) { let x = await 1; f() }"], ["D", "go(save)", "action go(f) { await f() }"], ["D", "go(save)", "action go(f) { try { f() } catch (e) { } }"], ["D", "go(save)", "action go(f) { try { let p = f(); await 1; } catch (e) { } }"], ["D", "go(save)", "action go(f) { try { } catch (e) { } finally { await f() } }"], ["D", "go(save)", "action go(f) { try { throw 1 } catch (e) { await f() } }"],
 ["ok", "go2(save)", "action go(f) { try { await f() } catch (e) { } }\n  action go2(f) { await go(f) }"], ["D", "go2(save)", "action go(f) { f() }\n  action go2(f) { await go(f) }"],
 ["D", "try { save() } catch (e) { }"], ["D", "(1 && save)()"], ["D", "(false || save)()"], ["D", "[1].map(() => save)[0]()"], ["D", "[save][0]()"], ["D", "props.items.forEach(save)"], ["D", "props.items.forEach(() => save())"], ["D", "props.items.sort(() => save())"],
 ["D", "let f = null ?? save; f()"], ["D", "let o = { go: () => save }; o.go()()"], ["D", "let o = { ...{ x: 1 }, ...{ go: save } }; o.go()"], ["D", "let o = { go: save }; let q = { a: o, b: [o] }; q.b[0].go()"], ["D", "let o = omitGo(save); o.b.go()", "", "fn omitGo(f) => ({ b: { go: f } })"],
 // lists
 ["M", "let xs = src; xs.push(1)"], ["M", "let xs = [src][0]; xs.push(1)"], ["ok", "let xs = [...src]; xs.push(1)"], ["ok", "let xs = src.slice(); xs.sort()"], ["ok", "src.slice().sort()"], ["ok", "src.map(x => x).reverse()"], ["ok", "let xs = []; for (const x of src) { xs.push(x) }"], ["ok", "let xs = []; src.forEach(x => { xs.push(x) })"], ["ok", "let xs = []; if (note) { xs.push(1) } else { xs.push(2) }"],
 ["M", "let xs = [[], src][1]; xs.push(1)"], ["M", "let xs = note ? [] : src; xs.push(1)"], ["M", "let xs = src ?? []; xs.push(1)"], ["M", "let xs = [src]; xs[0].push(1)"], ["M", "let xs = [src]; xs.at(0).push(1)"], ["M", "let xs = [src]; for (const x of xs) { x.push(1) }"], ["M", "let xs = [src]; xs.forEach(x => { x.push(1) })"], ["M", "let xs = [src].flatMap(x => [x]); xs[0].push(1)"],
 ["M", "let xs = []; src := xs; xs.push(1)"], ["M", "let xs = [1]; src := v => xs; xs.push(1)"], ["M", "let xs = [1]; let o = { xs }; src := o.xs; xs.push(1)"], ["M", "let xs = [1]; for (const k of [1, 2]) { xs.push(k); src := xs }"], ["M", "let xs = [1]; [1, 2].forEach(k => { xs.push(k); src := xs })"], ["M", "let xs = [1]; let f = () => { src := xs }; f(); xs.push(2)"], ["M", "let xs = [1]; let f = () => { xs.push(2) }; src := xs; f()"], ["M", "let xs = [1]; let ys = xs; src := ys; xs.push(2)"], ["M", "let xs = [1]; src := xs.sort(); xs.push(2)"], ["M", "let xs = [1]; let ys = xs.fill(0); src := ys; xs.push(2)"], ["M", "let xs = [1]; let ys = xs.reverse().sort(); src := ys; xs.push(2)"],
 ["M", "let xs = [1]; keep(xs); xs.push(2)", "", "fn keep(x) => x"], ["ok", "let xs = [1]; xs.push(2); src := xs"], ["M", "let xs = [1]; let ys = [xs].flat(0)[0]; src := ys; xs.push(1)"], ["ok", "let xs = [1]; let n = xs.length; xs.push(n); note := xs.join()"], ["ok", "let xs = src.filter(x => x); xs.sort(); src := xs"], ["M", "let xs = [1]; try { src := xs } catch (e) { } xs.push(1)"], ["M", "let xs = [1]; if (note) { src := xs }; xs.push(1)"], ["ok", "let xs = [1]; if (note) { src := xs; return undefined }; xs.push(1)"],
 ["ok", "let o = src.reduce((acc, x) => { acc.push(x); return acc }, [])"], ["M", "let o = [src, src].reduce((acc, x) => { acc.push(1); return x }, [])"], ["M", "let o = [1, 2].reduce((acc, x) => { acc.push(1); src := acc; return acc }, [])"], ["M", "props.items.push(1)"], ["ok", "ctx().sort()"], ["ok", "let c = ctx(); c.fill()"], ["M", "ctx().list.push(1)"], ["M", "ctx().items().push(1)"], ["M", "src.push(1)"], ["ok", "let o = { push: x => x }; let p = o; p.push(1)"], ["ok", "let o = { a: { sort: () => 1 } }; o.a.sort()"], ["ok", "let o = { push: x => x }; o[\"push\"](1)"], ["ok", "let s = stack(); s.push(1); s.pop()", "", "fn stack() => ({ push: x => x, pop: () => 1 })"], ["M", "let o = { a: src }; let p = o; p.a.push(1)"], ["M", "let o = { push: x => src.push(x) }; let p = o; p.push(1)"], ["M", "src[\"push\"](1)"], ["ok", "let xs = src[\"slice\"](); xs[\"sort\"]()"], ["M", "let xs = [1]; src := xs; xs[\"sort\"]()"], ["M", "let o = { slice: () => src }; let xs = o[\"slice\"](); xs.push(1)"], ["M", "[1][\"push\"][\"apply\"](src, [1])"], ["D", "save[\"call\"](null)"], ["D", "let f = save[\"bind\"](null); f()"], ["M", "roles[\"sort\"]()"], ["M", "src?.push(1)"],
 ["M", "let xs = [1]; let i = xs.values(); src := xs; xs.push(1)"], ["M", "let a = [1]; let b = a; b.push(2); src := a; b.push(3)"], ["M", "let xs = [1]; src.forEach((x, i, all) => { all.push(1) })"], ["M", "let p = src.push; p.call(src, 1)"], ["M", "[].push.apply(src, [1])"], ["M", "f(xs => { xs.push(1) })", "", "fn f(g) => g([1])"], ["M", "f(xs => { xs.push(1) }, src)", "", "fn f(g, s) => g(s)"],
];

// ---- a helper that answers a closure, through one, two or three calls
const forwardApi = `export error Refused
export fn save(name: string): Promise<void> rejects(Refused)
export fn quiet(name: string): void
export fn hostPromise(f: () => Promise<void>): void`;
const forwarding = (decl, attr, body = "") => `import {save, quiet, hostPromise} from "./api.js"
fn later(g) => () => g("a")
fn twice(g) => () => () => g("a")
fn call(g) => g("a")
fn hold(g) => { go: () => g("a") }
export default component App() {
  source note := ""
  ${decl}
  <button onClick={${attr}}>{note}</button>
}`;
const L = [["", '((g) => () => g("a"))(save)'], ["mk = g => () => g(\"a\")", "mk(save)"], ["", "later(save)"], ["", "() => later(save)()"], ["", "() => { later(save)() }"], ["", "() => { call(save) }"], ["", "() => call(save)"], ["", "() => twice(save)()()"], ["", "twice(save)()"], ["h = hold(save)", "h.go"], ["", "hold(save).go"], ["", '((g) => () => g("a"))(quiet)'],
 ["action go() { try { await later(save)() } catch (e) { note := \"x\" } }", "go"], ["action go() { try { await call(save) } catch (e) { note := \"x\" } }", "go"], ["", "() => hostPromise(() => call(save))"], ["", "() => hostPromise(later(save))"], ["", '((g) => () => { g("a") })(save)'], ["", '((g) => () => ((k) => k("a"))(g))(save)']];
const forwarded = "D D D D D D D D D D D ok ok ok ok ok D D".split(" ");

// ---- a JavaScript function's untyped parameter, and the conversions that call a function (`toString`, `join`, `+`)
const hostApi = `export error Refused
export fn save(name: string): Promise<void> rejects(Refused)
export fn quiet(name: string): Promise<void>
export fn host(f: any): void
export fn hostVoid(f: () => void): void
export fn hostPromise(f: () => Promise<void>): void
export fn hostUnknown(f: unknown): void
export fn hostFn(f: Function): void
export pure fn id(x: any): any
export fn put(xs: any, x: any): void`;
const handed = body => `import {save, quiet, host, hostVoid, hostPromise, hostUnknown, hostFn, id, put} from "./api.js"
export default component App() {
  source note := ""
  <button onClick={(e) => { ${body}; note := "y" }}>{note}</button>
}`;
const bodies = [
  'host(() => save("a"))', 'host(() => { save("a") })', 'host(() => quiet("a"))', 'host(save)', 'host(quiet)',
  'hostVoid(() => save("a"))', 'hostVoid(save)', 'hostPromise(() => save("a"))', 'hostPromise(save)', 'hostUnknown(() => save("a"))', 'hostUnknown(save)', 'hostFn(() => save("a"))', 'hostFn(save)',
  'host({ go: () => save("a") })', 'host([() => save("a")])', 'host({ go: save })', 'host([save])', 'put([], () => save("a"))', 'put([], save)',
  'id(() => save("a"))()', 'id(save)("a")', 'let f = () => save("a"); host(f)', 'let o = { go: () => save("a") }; host(o.go)',
  '[1].toString.call({ join: () => save("a") })', '[1].toString.call({ join: () => { save("a") } })', '[1].join.call({ length: 1, 0: { toString: () => save("a") } })',
  '`${{ toString: () => save("a") }}`', '"" + { toString: () => save("a") }', '[{ toString: () => save("a") }].join("")', '[[1]].flat.call({ length: 1, 0: save })[0]("a")',
  '[1].map.call({ length: 1, 0: save }, f => f)[0]("a")', '[1].concat.call(save)[0]("a")', '[1].forEach.call([save], f => { f("a") })',
];
const safe = new Set(['host(() => quiet("a"))', "host(quiet)", 'hostPromise(() => save("a"))', "hostPromise(save)"]);

const one = s => s.replaceAll("\n", " ; ");
export default [
  ...P.map(([w, b, d = "", t = ""]) => ({ id: [d, t, b].filter(Boolean).map(one).join(" | "), want: want[w], files: { "/app/api.d.rx": handlerApi, "/app/main.rx": inHandler(b, d, t) } })),
  ...L.map(([d, a], i) => ({ id: `forwarded: ${d && d + " | "}${a}`, want: want[forwarded[i]], files: { "/app/api.d.rx": forwardApi, "/app/main.rx": forwarding(d, a) } })),
  ...bodies.map(b => ({ id: `handed: ${b}`, want: want[safe.has(b) ? "ok" : "D"], files: { "/app/api.d.rx": hostApi, "/app/main.rx": handed(b) } })),
];
