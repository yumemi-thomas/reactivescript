const leaf = `export source count := 0
export action bump() { count := count + 1 }
export action reach(o: any) { o.k() }
`;
const names = ["count", "bump", "reach"];
const W = ["EFFECT_WRITES_OWN_SOURCE"];
const out = [];
const add = (id, top, body, want, files) => out.push({ id, leaf, top, body, want, names, files });
const run = call => `effect (count, f) { if ($0 < 4) { ${call} } }\n<p>{count}</p>`;
const given = (types, t) => `${types}\nsource f := () => 0\nexport action install(h: ${t}) { f := () => h }`;
add("unsafe given, imported fn type from rx", given('import type { H } from "./types.rx"', "H"), run("$1()"), W, { "types.rx": "export type H = () => void\n" });
add("unsafe given, imported fn type from rx (plain import)", given('import { H } from "./types.rx"', "H"), run("$1()"), W, { "types.rx": "export type H = () => void\n" });
add("safe given, imported data type from rx", given('import type { H } from "./types.rx"', "H"), run("$1()"), [], { "types.rx": "export type H = { id: string }\n" });
add("unsafe given, generic param T", `source f := () => 0\nexport action install<T>(h: T) { f := () => h }`, run("$1()"), W);
add("unsafe given, Element", given("", "Element"), run("$1()"), W);
export default out;
