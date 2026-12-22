// Items 1 and 2 across modules (2026-12-18, follow-ups 2): what an imported source may hold and what an imported action
// answers come from the module's signature (version 8). Locally and through a two-module barrel.
const leaf = `export source count := 0
export action bump() { count := count + 1 }
export source f := () => 0
export action install(h: any) { f := () => h }
export source g := () => 0
export action setG(h: number) { g := () => () => h }
export source r := { k: () => 0 }
export action swap() { r := { k: bump } }
export source q := { k: () => 0 }
export action swapSafe() { q := { k: () => 1, o: bump } }
export source kept: (() => number)[] := []
export action register(read: () => number) { kept := [...kept, read] }
export action pick(o: any) { return o.k }
`;
const names = ["count", "bump", "f", "install", "g", "setG", "r", "swap", "q", "swapSafe", "kept", "register", "pick"];
const W = ["EFFECT_WRITES_OWN_SOURCE"];
const fx = (inputs, call) => `effect (${inputs}) { if ($0 < 4) { ${call} } }\n<p>{count}</p>`;
const out = [];
const add = (id, body, want) => out.push({ id, leaf, body, want, names });
add("unsafe f given from elsewhere", fx("count, f", "$1()"), W);
add("safe g given data", fx("count, g", "$1()()"), []);
add("unsafe r written with bump", fx("count, r", "$1.k()"), W);
add("safe q's k never bump", fx("count, q", "$1.k()"), []);
add("unsafe kept item called", fx("count, kept", "$1[0]()"), W);
add("unsafe pick answers bump", fx("count", "pick({ k: bump })()"), W);
add("safe pick answers a closure", fx("count", "pick({ k: () => 0, o: bump })()"), []);
export default out;
