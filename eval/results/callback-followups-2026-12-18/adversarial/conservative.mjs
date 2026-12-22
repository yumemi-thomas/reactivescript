// The one coarse rule kept (02 C-3): a parameter handed to a callee that is itself a parameter counts as called, whatever
// that callee does with it. These rows show the cost: each is refused although the callee handed in only ignores or keeps.
const leaf = `import { later } from "./host.js"
export source count := 0
export action bump() { count := count + 1 }
export action ignore(f: () => void) { }
export action keep(f: () => void) { later(f) }
export action hof(o: any, f: any) { o(f) }
`;
const names = ["count", "bump", "ignore", "keep", "hof"];
const W = ["EFFECT_WRITES_OWN_SOURCE"];
const files = { "host.d.rx": "export fn later(f: handler () => void): void" };
const loop = s => `effect (count) { if ($0 < 4) { ${s} } }\n<p>{count}</p>`;
export default [
  { id: "hof(ignore, bump): refused, conservatively", leaf, body: loop("hof(ignore, bump)"), want: W, names, files },
  { id: "hof(keep, bump): refused, conservatively", leaf, body: loop("hof(keep, bump)"), want: W, names, files },
  { id: "ignore(bump): accepted (control)", leaf, body: loop("ignore(bump)"), want: [], names, files },
  { id: "keep(bump): accepted (control)", leaf, body: loop("keep(bump)"), want: [], names, files },
];
