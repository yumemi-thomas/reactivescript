// Item 1's declared types (2026-12-18, follow-ups 2, after the timing pass): what a parameter or a source is declared as
// decides whether it may hold a function (`data_type`). A local type is read: a local alias of a function type, a record
// alias with a function field and an interface with a method are not data (the first draft of this round took every
// named type as data, so the unsafe rows here were accepted by it too); an alias of plain fields is. Each source here is
// declared at the top of the module, where the declared type is read.
const leaf = `export source count := 0
export action bump() { count := count + 1 }
export action reach(o: any) { o.k() }
`;
const names = ["count", "bump", "reach"];
const W = ["EFFECT_WRITES_OWN_SOURCE"];
const out = [];
const add = (id, top, body, want) => out.push({ id, leaf, top, body, want, names });
const run = call => `effect (count, f) { if ($0 < 4) { ${call} } }\n<p>{count}</p>`;
const swap = (call, write) => run(call) + `<button onClick={() => { ${write} }}>swap</button>`;
// given from elsewhere: an exported action of the main module stores its parameter in the source
const given = (types, t) => `${types}\nsource f := () => 0\nexport action install(h: ${t}) { f := () => h }`;
add("unsafe given, a function alias", given("type H = () => void", "H"), run("$1()"), W);
add("unsafe given, an alias of a function alias", given("type G = () => void\ntype H = G | null", "H"), run("$1()"), W);
add("unsafe given, a record alias with a function", given("type H = { k: () => void }", "H"), run("$1()"), W);
add("unsafe given, an interface with a method", given("interface H { k(): void }", "H"), run("$1()"), W);
// a type this module does not declare (from elsewhere, or a type parameter) is taken as data for a parameter given from
// elsewhere, as every name was before: a limitation, kept for what generic packages store (packages/edits' `run(op: O)`)
add("accepted, as before: given, a type from elsewhere", given("", "Element"), run("$1()"), []);
add("safe given, a data alias", given("type H = { id: string; n: number }", "H"), run("$1()"), []);
add("safe given, an alias of a data alias", given("type D = { id: string; done?: boolean }\ntype H = D[]", "H"), run("$1()"), []);
add("safe given, literals", given("", '"a" | "b" | 1'), run("$1()"), []);
// a source declared with a type that may hold a function is read; one declared as data holds none
add("unsafe source, a record alias with a function", "type R = { k: () => void }\nsource f: R := { k: () => 0 }", swap("$1.k()", "f := { k: bump }"), W);
add("unsafe source, an interface with a method", "interface R { k(): void }\nsource f: R := { k: () => 0 }", swap("$1.k()", "f := { k: bump }"), W);
add("unsafe source, a function type", "source f: () => void := () => 0", swap("$1()", "f := () => bump"), W);
add("safe source, a function type", "source f: () => number := () => 0", swap("$1()", "f := () => () => 1"), []);
add("safe source, a record alias, another field", "type R = { k: () => void; o?: () => void }\nsource f: R := { k: () => 0 }", swap("$1.k()", "f := { k: () => 1, o: bump }"), []);
export default out;
