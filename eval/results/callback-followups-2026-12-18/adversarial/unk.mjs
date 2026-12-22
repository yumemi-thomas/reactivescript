const leaf = `export source count := 0
export action bump() { count := count + 1 }
export action reach(o: any) { o.k() }
export action reachAll(o: any) { o() }
`;
const names = ["count", "bump", "reach", "reachAll"];
const W = ["EFFECT_WRITES_OWN_SOURCE"];
const out = [];
const add = (id, body, want) => out.push({ id, leaf, body, want, names });
const swap = (decl, w) => `${decl}\neffect (count, f) { if ($0 < 4) { ${w} } }\n<p>{count}</p><button onClick={() => { f := ${decl.includes("{ k") ? "{ k: bump }" : "bump"} }}>swap</button>`;
add("direct $1()", swap("source f := () => 0", "$1()"), W);
add("reachAll($1)", swap("source f := () => 0", "reachAll($1)"), W);
add("reach($1)", swap("source f := { k: () => 0 }", "reach($1)"), W);
add("$1.k()", swap("source f := { k: () => 0 }", "$1.k()"), W);
export default out;
