// IO-2 (2026-12-21, second review round): a function kept in a source and called while something is computed. A command it
// calls would run again on every render, so what reaches the source must only compute, however it gets there: as the first
// value, by a write, by name, through actions, records, lists, props, factories and other modules. Each refused program
// stands beside the one that differs only in giving a pure function (or in calling it from a handler), which is accepted.
// safety.mjs runs them by the crate and ref/, directly and through printed signatures.
const IO = ["IO_IN_REACTIVE"], ACTION = ["ACTION_CALLED_IN_OWNED_SCOPE"];
const API = { "api.d.rx": "export fn tick(): number\nexport pure fn dbl(x: number): number\n" };
const HEAD = 'import { tick } from "./api"\nimport pure { dbl } from "./api"\n', F = "(x: number) => number";
export const cases = [];
const test = (id, want, main, files = {}) => cases.push({ id: "given " + id, entry: "main.rx", files: { ...API, ...files, "main.rx": HEAD + main }, want, spa: true });
const app = (body, before = "") => `${before}export default component App() {\n${body}\n}\n`;
const button = act => `<button onClick={() => { ${act} }}>w</button>`;
const WRITER = "x => tick() + x", PURE = "x => dbl(x)";
/** The program with `@` a function that calls a command, and with `@` a pure one. */
const pair = (id, body, { before = "", files = {}, want = IO } = {}) => {
  for (const [what, f, w] of [["a command", WRITER, want], ["a pure function", PURE, []]]) {
    const put = s => s.replaceAll("@", f);
    test(`${id}: ${what}`, w, app(put(body), put(before)), Object.fromEntries(Object.entries(files).map(([k, v]) => [k, put(v)])));
  }
};

// 1. In one module.
const VIEWS = { view: "  <p>{cb(1)}</p>", equation: "  y = cb(1)\n  <p>{y}</p>", "list callback": "  ys = [1, 2].map(n => cb(n))\n  <p>{ys.length}</p>", fn: "  fn show() => cb(1)\n  <p>{show()}</p>",
  "effect input": "  effect (cb(1)) { log($0) }\n  <p>x</p>" };
for (const [how, view] of Object.entries(VIEWS)) {
  pair(`first value, called in ${how}`, `  source cb: ${F} := @\n${view}`);
  pair(`written later, called in ${how}`, `  source cb: ${F} := x => x\n${view}${button("cb := () => (x: number) => ((@)(x))")}`);
  pair(`written later by name, called in ${how}`, `  source cb: ${F} := x => x\n${view}${button("cb := () => named")}`, { before: "fn named(x: number): number => (@)(x)\n" });
}
const LOCAL = `  source cb: ${F} := x => x\n  action put(f: ${F}) { cb := () => f }\n`, SHOW = "  <p>{cb(1)}</p>";
pair("through an action", LOCAL + SHOW + button("put(@)"));
pair("through an action that hands it on", `${LOCAL}  action arm(f: ${F}) { put(x => f(x)) }\n${SHOW}${button("arm(@)")}`);
pair("bound to a name in the handler", LOCAL + SHOW + button(`let f: ${F} = @; put(f)`));
pair("called in a handler only", LOCAL + button("put(@)") + button("cb(1)"), { want: [] });
pair("in a record's field", `  source box := { run: @, calm: (x: number) => x }\n  <p>{box.run(1)}</p>`);
pair("in a record's other field", `  source box := { run: @, calm: (x: number) => x }\n  <p>{box.calm(1)}</p>`, { want: [] });
pair("written to a record's field", `  source box: { run: ${F} } := { run: x => x }\n  <p>{box.run(1)}</p>${button("box.run := () => (x: number) => ((@)(x))")}`);
pair("from another source", `  source a: ${F} := @\n  source b: ${F} := x => x\n  <p>{b(1)}</p>${button("b := () => a")}`);
pair("kept from a prop", "  <Child f={@} />", { before: `component Child(props: { f: ${F} }) {\n  source g: ${F} := peek(props.f)\n  <i>{g(1)}</i>\n}\n` });
pair("a prop called by the component's own fn", "  <Child f={@} />", { before: `component Child(props: { f: ${F} }) {\n  fn show() => props.f(1)\n  <i>{show()}</i>\n}\n` });
pair("a prop called by the component's own fn in a handler", "  <Child f={@} />", { want: [], before: `component Child(props: { f: ${F} }) {\n  fn show() => props.f(1)\n  ${button("show()")}\n}\n` });
pair("the action given as a prop", `${LOCAL}${SHOW}<Child set={put} />`, { before: `component Child(props: { set: (f: ${F}) => void }) { ${button("props.set(@)")} }\n` });
test("a source that holds an action, called in the view", ACTION, app("  source n := 0\n  action add() { n := n + 1 }\n  source cb: () => void := add\n  <p>{str(cb())}</p>"));
test("a source that holds an action, called in a handler", [], app("  source n := 0\n  action add() { n := n + 1 }\n  source cb: () => void := add\n  <button onClick={() => { cb() }}>{n}</button>"));

// 2. Across modules: the library declares the source and the action, the importer gives the function.
const PUT = `export source cb: ${F} := x => x\nexport action put(f: ${F}) { cb := () => f }\n`;
const LIB = { "lib.rx": HEAD + PUT }, from = (names, file = "lib") => `import { ${names} } from "./${file}.rx"\n`;
pair("across modules: first value", SHOW, { before: from("cb"), files: { "lib.rx": `${HEAD}export source cb: ${F} := @\n` } });
pair("across modules: through the library's action", SHOW + button("put(@)"), { before: from("cb, put"), files: LIB });
pair("across modules: called in the importer's fn", `  fn show() => cb(2)\n  <p>{show()}</p>${button("put(@)")}`, { before: from("cb, put"), files: LIB });
pair("across modules: called in a handler only", button("put(@)") + button("cb(1)"), { before: from("cb, put"), files: LIB, want: [] });
pair("across modules: the library's component calls it", `  <Show />${button("put(@)")}`, { before: from("Show, put"), files: { "lib.rx": `${HEAD}${PUT}export component Show() { <i>{cb(1)}</i> }\n` } });
pair("across modules: the library's equation calls it", `  <p>{total}</p>${button("put(@)")}`, { before: from("total, put"), files: { "lib.rx": `${HEAD}${PUT}export total = cb(2)\n` } });
pair("across modules: the library's fn calls it", `  <p>{show()}</p>${button("put(@)")}`, { before: from("show, put"), files: { "lib.rx": `${HEAD}${PUT}export fn show() => cb(2)\n` } });
pair("across modules: through a prop", `${SHOW}<Arm f={@} />`, { before: `${from("cb, put")}component Arm(props: { f: ${F} }) { ${button("put(props.f)")} }\n`, files: LIB });
pair("across modules: each of a list", SHOW + button(`[(@) as ${F}].forEach(put)`.replace(` as ${F}`, "")), { before: from("cb, put"), files: LIB });
for (const [how, code] of Object.entries({ "": "x => f(x)", ", its answer changed": "x => x > 0 ? f(x) + 1 : 0" })) {
  pair(`across modules: the library's own wrapper${how}`, SHOW + button("arm(@)"), { before: from("cb, arm"), files: { "lib.rx": `${HEAD}${PUT}export action arm(f: ${F}) { put(${code}) }\n` } });
}
pair("across modules: behind a getter", `  <p>{st.get()(1)}</p>${button("arm(@)")}`, { before: from("st, arm"),
  files: { "lib.rx": `export source st: { get: () => ${F} } := { get: () => x => x }\nexport action arm(f: ${F}) { st := { get: () => f } }\n` } });
pair("across modules: a third module's action", SHOW + button("arm(@)"), { before: from("cb") + from("arm", "mid"), files: { ...LIB, "mid.rx": `${from("put")}export action arm(f: ${F}) { put(f) }\n` } });
pair("across modules: a third module's component", `  <Show />${button("put(@)")}`, { before: from("put") + from("Show", "show"), files: { ...LIB, "show.rx": `${from("cb")}export component Show() { <i>{cb(1)}</i> }\n` } });
pair("across modules: a component that keeps its prop", "  <Child f={@} />", { before: from("Child"), files: { "lib.rx": `export component Child(props: { f: ${F} }) {\n  source g: ${F} := peek(props.f)\n  <i>{g(1)}</i>\n}\n` } });

// 3. A record of two functions: the one the view calls must be pure, the one a handler calls may be a command.
const ROWS = `type Item = { id: number; render: ${F}; onRemove: () => void }
source items: Item[] := []
export action add(render: ${F}, onRemove: () => void) { items := [...items, { id: items.length, render, onRemove }] }
export component List() {
  <ul>{for i in items { <li>{i.render(1)}<button onClick={() => { i.onRemove() }}>x</button></li> }}</ul>
}
`;
pair("across modules: a record's view function", `  <List />${button("add(@, () => {})")}`, { before: from("List, add"), files: { "lib.rx": ROWS } });
test("across modules: a record's handler may be a command", [], from("List, add") + app(`  <List />${button("add(x => x, () => { tick() })")}`), { "lib.rx": ROWS });

// 4. Factories: each instance has its own source.
const MAKE = `export fn holder() { source g: ${F} := x => x; action put(f: ${F}) { g := () => f }; { g, put } }\n`;
pair("across modules: an instance's action", `  h = holder()\n  <p>{h.g(1)}</p>${button("h.put(@)")}`, { before: from("holder"), files: { "lib.rx": MAKE } });
pair("across modules: another instance's action", `  a = holder()\n  b = holder()\n  <p>{a.g(1)}</p>${button("b.put(@); b.g(1)")}`, { before: from("holder"), files: { "lib.rx": MAKE }, want: [] });
pair("across modules: a factory's own argument", "  h = holder(@)\n  <p>{h.g(1)}</p>", { before: from("holder"), files: { "lib.rx": `export fn holder(f: ${F}) { source g: ${F} := f; { g } }\n` } });

// 5. (2026-12-21, third review) What a JavaScript function answers may call the functions it was given.
const JS = { "js.d.rx": `export type Fmt = ${F}
export pure fn compose(f: ${F}, g: ${F}): ${F}
export pure fn opts(o: { f: Fmt }): { run: Fmt; label: string }
export pure fn curry(f: ${F}): (k: number) => ${F}
export pure fn once<T>(f: T): T
export pure fn bare(f: any): any
export pure fn pick<T, U>(f: T, other: U): U
export pure fn all<T>(fs: T[]): T[]
export pure fn both<T>(asks: (Promise<T> | null)[]): Promise<(T | null)[]>
export pure fn apply(f: ${F}, x: number): number
export pure fn table(cell: ${F}, rows: number[]): { rows: number[]; title: string }
export const kit: { wrap: (f: ${F}) => ${F} }
` }, WRAP = 'import pure { compose, opts, curry, once, bare, pick, all, apply, table, kit } from "./js"\n';
const CB = `  source cb: ${F} := x => x\n`;
const wrapped = (id, body, more = {}) => pair("wrapped by JavaScript: " + id, body, { ...more, before: WRAP + (more.before ?? ""), files: { ...JS, ...more.files } });
for (const [how, x] of Object.entries({ "a function of two": "compose(@, dbl)", "the second of two": "compose(dbl, @)", "twice": "compose(compose(@, dbl), dbl)", "a record's field": "opts({ f: @ }).run", "a curried one": "curry(@)(2)",
  "the same type": "once(@)", "a value of any type": "bare(@)", "a list's item": "all([dbl, @])[1]", "a method": "kit.wrap(@)" })) {
  wrapped(`${how}, written by a handler`, `${CB}${SHOW}${button(`cb := () => ${x}`)}`);
  wrapped(`${how}, given to an action`, `${LOCAL}${SHOW}${button(`put(${x})`)}`);
  wrapped(`${how}, called in a handler only`, `${LOCAL}${button(`put(${x})`)}${button("cb(1)")}`, { want: [] });
}
wrapped("a parameter", `${CB}  action put(f: ${F}) { cb := () => compose(f, dbl) }\n${SHOW}${button("put(@)")}`);
wrapped("a parameter, through a name", `${CB}  action put(f: ${F}) { const g = compose(f, dbl); cb := () => g }\n${SHOW}${button("put(@)")}`);
wrapped("across modules", SHOW + button("put(compose(@, dbl))"), { before: from("cb, put"), files: LIB });
wrapped("across modules, by the library's action", SHOW + button("arm(@)"), { before: from("cb, arm"), files: { "lib.rx": `${HEAD}${WRAP}${PUT}export action arm(f: ${F}) { put(compose(f, dbl)) }\n` } });
wrapped("across modules, by the library's fn", SHOW + button("put(soft(@))"), { before: from("cb, put, soft"), files: { "lib.rx": `${HEAD}${WRAP}${PUT}export fn soft(f: ${F}): ${F} => compose(f, dbl)\n` } });
wrapped("another function of the answer's type is given", `${CB}${SHOW}${button("cb := () => pick(@, dbl)")}`, { want: [] });
wrapped("the answer is a number", `  source n := 0\n  <p>{n}</p>${button("let x = apply(@, 1); n := x")}`, { want: [] });
wrapped("the answer is a record of data", `  source t: { rows: number[]; title: string } := { rows: [], title: "" }\n  <p>{t.rows.map(r => dbl(r)).length}{t.title}</p>${button("let x = table(@, [1]); t := () => x")}`, { want: [] });
wrapped("a field of data beside it", `  source o: { run: ${F}; label: string } := { run: x => x, label: "" }\n  <p>{o.label}</p>${button("o := () => opts({ f: @ })")}`, { want: [] });
wrapped("a debounced command as a handler", `  <button onClick={bare(@)}>w</button>`, { want: [] });

// 6. The action that stores is itself given to a function, which calls it (a relay).
const SET = `(f: ${F}) => void`, GIVE = `action give(set: ${SET}) { set(@) }\n`;
const relay = (id, body, more = {}) => pair("relayed: " + id, body, more);
relay("a module's action", LOCAL + SHOW + button("give(put)"), { before: GIVE });
relay("the component's action", `${LOCAL}  ${GIVE}${SHOW}${button("give(put)")}`);
relay("a local closure", LOCAL + SHOW + button(`const give = (set: ${SET}) => { set(@) }; give(put)`));
relay("each of a list", LOCAL + SHOW + button("[put].forEach(set => { set(@) })"));
relay("a record's field", LOCAL + SHOW + button("const o = { set: put }; o.set(@)"));
relay("a context", `${LOCAL}  provide Set = put\n${SHOW}<Child />`, { before: `context Set: ${SET}\ncomponent Child() { set = use Set\n  ${button("set(@)")} }\n` });
relay("both given", LOCAL + SHOW + button("each(@, put)"), { before: `action each(f: ${F}, set: ${SET}) { set(f) }\n` });
relay("through two", LOCAL + SHOW + button("twice(@, put)"), { before: `action each(f: ${F}, set: ${SET}) { set(f) }\naction twice(f: ${F}, set: ${SET}) { each(f, set) }\n` });
relay("the action fixed, the function given", LOCAL + `  action arm(f: ${F}) { each(f, put) }\n` + SHOW + button("arm(@)"), { before: `action each(f: ${F}, set: ${SET}) { set(f) }\n` });
relay("the function changed on the way", LOCAL + SHOW + button("each(@, put)"), { before: `action each(f: ${F}, set: ${SET}) { set(x => f(x) + 1) }\n` });
relay("called in a handler only", LOCAL + button("give(put)") + button("cb(1)"), { before: GIVE, want: [] });
// each call is asked with what it gives, not with what another one does
relay("a command to a source only a handler calls, by the same relay", `${LOCAL}  source later: ${F} := x => x\n  action keep(f: ${F}) { later := () => f }\n${SHOW}${button("each(@, keep); each(dbl, put)")}${button("later(1)")}`,
  { before: `action each(f: ${F}, set: ${SET}) { set(f) }\n`, want: [] });
const EACH = `export action each(f: ${F}, set: ${SET}) { set(f) }\nexport ${GIVE}`;
relay("the library's action, the app's relay", SHOW + button("give(put)"), { before: from("cb, put") + GIVE, files: LIB });
relay("the app's action, the library's relay", LOCAL + SHOW + button("each(@, put)"), { before: from("each"), files: { "lib.rx": HEAD + EACH.replace("@", "x => x") } });
relay("both the library's", SHOW + button("each(@, put)"), { before: from("cb, put, each"), files: { "lib.rx": HEAD + PUT + EACH.replace("@", "x => x") } });
relay("the library's command, by its relay", LOCAL + SHOW + button("give(put)"), { before: from("give"), files: { "lib.rx": HEAD + EACH } });
relay("a third module's action over the library's relay", SHOW + button("arm(@)"), { before: from("cb") + from("arm", "mid"),
  files: { "lib.rx": HEAD + PUT + EACH.replace("@", "x => x"), "mid.rx": `${from("put, each")}export action arm(f: ${F}) { each(f, put) }\n` } });
relay("the library's component calls it", `  <Show />${button("each(@, put)")}`, { before: from("Show, put, each"), files: { "lib.rx": `${HEAD}${PUT}${EACH.replace("@", "x => x")}export component Show() { <i>{cb(1)}</i> }\n` } });
const TWO = `action both(render: ${F}, act: () => void, set: (r: ${F}, a: () => void) => void) { set(render, act) }\n`;
relay("a record's view function", `  <List />${button("both(@, () => {}, add)")}`, { before: from("List, add") + TWO, files: { "lib.rx": ROWS } });
test("relayed: a record's handler may be a command", [], from("List, add") + TWO + app(`  <List />${button("both(x => x, () => { tick() }, add)")}`), { "lib.rx": ROWS });

// 7. Their cost: a function wrapped or relayed many times over is still one function (each of these took minutes, or gave up).
const many = (n, f) => Array.from({ length: n }, (_, i) => f(i)).join("");
wrapped("24 times over", `${CB}  action go() {\n    const a0 = compose(@, cb)\n${many(24, i => `    const a${i + 1} = compose(a${i}, a${i})\n`)}    cb := () => a24\n  }\n${SHOW}${button("go()")}`);
wrapped("what it held before", `${CB}${SHOW}${button("cb := old => compose(old, compose(old, @))")}`);
wrapped("twelve sources of each other", `${many(12, i => `  source c${i}: ${F} := x => x\n`)}  action mix() {\n${many(12, i => `    c${i} := old => compose(old, compose(c${(i + 1) % 12}, c${(i + 5) % 12}))\n`)}    c7 := () => @\n  }\n  <p>{c0(1)}</p>${button("mix()")}`);
wrapped("lists of each other", `  source fs: (${F})[] := [x => x]\n  source gs: (${F})[] := []\n  action go() { fs := old => all([...old, ...gs].map(f => compose(f, f)))\n    gs := old => [...all(fs), ...old, once(old[0]), @] }\n  <p>{fs.map(f => f(1)).length}</p>${button("go()")}`);
relay("through 24, twice each", LOCAL + SHOW + button("r24(@, put)"), { before: `action r0(f: ${F}, set: ${SET}) { set(f) }\n${many(24, i => `action r${i + 1}(f: ${F}, set: ${SET}) { r${i}(f, set); r${i}(f, set) }\n`)}` });

// 8. (2026-12-21, fifth round) What a JavaScript function answers holds what it was given, as far as its types say: through a type
// parameter, `any`, `Function`, a record or a wider one, a callback's answer; in this module, and stored by another's action.
const HOLD = { "js.d.rx": `export pure fn once<T>(f: T): T
export pure fn boxed<T>(f: T): { run: T }
export pure fn lazy<T>(f: () => T): () => T
export pure fn getter<T>(f: T): { get(): T }
export pure fn pick<T, K extends keyof T>(o: T, k: K): T[K]
export pure fn pass<T, R>(v: T, k: (v: T) => R): R
export pure fn merge<A, B>(a: A, b: B): A & B
export pure fn entries<T>(o: Record<string, T>): [string, T][]
export pure fn loose(f: unknown): ${F}
export pure fn erased(f: Function): any
export pure fn compose(f: ${F}, g: ${F}): ${F}
export pure fn norm(r: { label: string }): { label: string }
export type Column<R> = { header: string; cell: (r: R) => string; onPick?: handler (r: R) => void }
export pure fn column<R>(c: Column<R>): Column<R>
export const kit: any
export const tool: { deep: { go<T>(f: T): T } }
` }, IN = 'import pure { once, boxed, lazy, getter, pick, pass, merge, entries, loose, erased, compose, norm, column } from "./js"\nimport { kit, tool } from "./js"\n';
const held = (id, body, more = {}) => pair("held by JavaScript: " + id, body, { ...more, before: IN + (more.before ?? ""), files: { ...HOLD, ...more.files } });
const stores = (x, by) => ({ "lib.rx": `import pure { dbl } from "./api"\n${IN}source cb: ${F} := x => x\nexport action put(f: ${F}) { cb := () => ${x} }\n${by === "go" ? "export action go() { cb(1) }" : "export component Shown() { <i>{cb(1)}</i> }"}\n` });
for (const [how, x] of Object.entries({ "a type parameter": "once(@)", "a field of one": "once({ run: @ }).run", "a record of one": "boxed(@).run", "what a callback answers": "lazy(() => @)()", "a method's answer": "getter(@).get()", "a field picked": 'pick({ run: @ }, "run")',
  "what a callback makes of it": "pass(@, g => g)", "two records merged": "merge({ a: 1 }, { run: @ }).run", "entries": "entries({ a: @ })[0][1]", "unknown": "loose(@)", "Function": "erased(@)", "wrappers in wrappers": "once(compose(once(@), dbl))",
  "a part of any": "kit.wrap(@)", "a part of a part of any": "kit.a.b(@)", "a generic method": "tool.deep.go(@)", "a list mapped by one": "[@].map(once)[0]" })) {
  held(`${how}, given to an action`, `${LOCAL}${SHOW}${button(`put(${x})`)}`);
  held(`${how}, by a fn with a function type`, `${LOCAL}${SHOW}${button("put(wrap(@))")}`, { before: `fn wrap(f: ${F}): ${F} => ${x.replace("@", "f")}\n` });
  held(`${how}, stored by another module's action`, `  <Shown />${button("put(@)")}`, { before: from("put, Shown"), files: stores(x.replace("@", "f")) });
  held(`${how}, stored there, called in a handler only`, `  <p>x</p>${button("put(@)")}${button("go()")}`, { before: from("put, go"), files: stores(x.replace("@", "f"), "go"), want: [] });
}
held("a parameter bound, stored by another module's action", `  <Shown />${button("put(@)")}`, { before: from("put, Shown"), files: stores("f.bind(null)") });
// at a type that shows less of it, in another module
for (const [type, [t, v, call]] of Object.entries({ any: ["any", "@", "V(1)"], Function: ["Function", "@", "V(1)"], "a method": ["{ go(x: number): number }", "{ go: @ }", "V.go(1)"], "a field of any": ["{ go: any }", "{ go: @ }", "V.go(1)"],
  "an optional field": [`{ go?: ${F} }`, "{ go: @ }", "(V.go ?? dbl)(1)"], "a Record": [`Record<string, ${F}>`, "{ go: @ }", 'V["go"](1)'], "a list, mapped": [`(${F})[]`, "[@]", "V.map(f => f(1)).length"] }))
  for (const [how, x] of [["as it is", "V"], ["through a type parameter", "once(V)"], ["through any", "kit.wrap(V)"]]) {
    const lib = b => ({ "lib.rx": `import pure { dbl } from "./api"\n${IN}${b}\n` }), at = (e, v) => (e === "V" ? call : call.replaceAll("V", "W")).replaceAll(e === "V" ? "V" : "W", e.replace("V", v));
    held(`${type}, ${how}, a prop`, `  <Box v={${v}} />`, { before: from("Box"), files: lib(`export component Box(props: { v: ${t} }) { <i>{${at(x, "props.v")}}</i> }`) });
    held(`${type}, ${how}, stored`, `  <Box />${button(`put(${v})`)}`, { before: from("Box, put"), files: lib(`source kept: any := undefined\nexport action put(v: ${t}) { kept := () => ${x.replace("V", "v")} }\nexport component Box() { <i>{kept ? ${call.replaceAll("V", "kept")} : 0}</i> }`) });
  }
// a record wider than its type, and what a handler-only field may do beside a cell that computes
held("a wider record, spread from a narrower type", `  source kept: { label: string; run?: ${F} } := { label: "y" }\n  <p>{kept.run ? kept.run(1) : 0}</p>${button('let r = { label: "x", run: @ }; kept := () => ({ ...norm(r) })')}`);
for (const [how, x] of [["written", "@"], ["through a type parameter", "column(@)"]]) held(`a column's cell, ${how}`, `  c = ${x.replace("@", '{ header: "h", cell: (r: number) => `${(@)(r)}`, onPick: (r: number) => { tick() } }').replace("{ tick() }", "tick()")}\n  <p onClick={() => { c.onPick?.(1) }}>{c.cell(1)}</p>`);
// O-4a: a list mapped by a function named there holds its items, so what stores it keeps them
for (const [what, f, want] of [["a component's own state", "x => n + x", ["REGION_ESCAPE"]], ["nothing of its own", "x => x + 1", []]]) for (const x of ["once(f)", "[f].map(once)[0]", "[[f]].flatMap(once)[0]", "[f].map(g => compose(g, g))[0]"])
  test(`held by JavaScript: ${x} kept by the module, a function with ${what}`, want, `${IN}source cb: ${F} := x => x\nexport action put(f: ${F}) { cb := () => ${x} }\n` + app(`  source n := 0\n  ${button(`put(${f})`)}${button("n := cb(1)")}`), HOLD);
