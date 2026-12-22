// Wave 6: mutable sources that hold functions. UNSAFE iff the effect can run bump synchronously.
const lib = `export source count := 0
export action bump() { count := count + 1 }
export action invoke(f: any) { f() }
export action ignore(f: any) { }
`;
const names = ["count", "bump", "invoke", "ignore"];
const W = ["EFFECT_WRITES_OWN_SOURCE"];
const out = [];
const add = (id, top, eff, click, want, deps = "count, s") => out.push({ id, lib, names, top, body: `effect (${deps}) { if ($0 < 4) { ${eff} } }\n<button onClick={() => { ${click} }}>{count}</button>`, want });
add("M1 unsafe list of functions, appended by an updater", "source s: (() => void)[] := []", "$1.forEach(f => { f() })", "s := xs => [...xs, bump]", W);
add("M2 safe list of functions, only harmless ones appended", "source s: (() => void)[] := []", "$1.forEach(f => { f() })", "s := xs => [...xs, () => {}]", []);
add("M3 unsafe copied from another source", "source a: (() => void) | null := null\nsource s: (() => void) | null := null", "$1?.()", "a := () => bump; s := () => a", W);
add("M4 unsafe copied in a second handler", "source a: (() => void) | null := null\nsource s: (() => void) | null := null\naction copy() { s := () => a }\naction setA() { a := () => bump }", "$1?.()", "setA(); copy()", W);
add("M5 unsafe a record's field replaced", "source s := { k: () => {} }", "$1.k()", "s := { ...s, k: bump }", W);
add("M6 unsafe chosen by a condition in the updater", "source s := () => {}", "$1()", "s := prev => count > 2 ? prev : bump", W);
add("M7 unsafe written through a helper fn's answer", "fn pickFn(c: boolean) => c ? bump : () => {}\nsource s := () => {}", "$1()", "s := () => pickFn(true)", W);
add("M8 unsafe an equation over the source is what the effect reads", "source s := () => {}\ng = s", "$1()", "s := () => bump", W, "count, g");
add("M9 unsafe an equation wrapping it in a record", "source s := () => {}\ng = { k: s }", "$1.k()", "s := () => bump", W, "count, g");
add("M10 unsafe the source holds invoke, the effect hands it bump", "source s := ignore", "$1(bump)", "s := () => invoke", W);
add("M11 safe the source only ever holds ignore", "source s := ignore", "$1(bump)", "s := () => ignore", []);
add("M12 unsafe store path write", "store st := { k: () => {} }", "$1.k()", "st.k := bump", W, "count, st");
add("M13 unsafe a Map of handlers", "source s: Map<string, () => void> := new Map()", '$1.get("a")?.()', 's := m => new Map([...m, ["a", bump]])', W);
add("M14 unsafe written from a list item selected by index", "source s := () => {}", "$1()", "let fs = [() => {}, bump]; s := () => fs[1]", W);
export default out;
