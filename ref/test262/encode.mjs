// One text for a value, the same for a value of another realm (Node's `vm` context) and a store's proxy: what the
// test262 runner compares. Exact where the runtimes' own `fmt` (JSON) is not: -0, NaN, the infinities, undefined in a
// list, a hole, a BigInt, a regular expression's source and flags, and a string's every code unit.
export function enc(v, seen = new Set()) {
  if (v === undefined) return "undefined";
  if (v === null) return "null";
  switch (typeof v) {
    case "number": return Object.is(v, -0) ? "-0" : String(v);
    case "bigint": return `${v}n`;
    case "string": return JSON.stringify(v).replace(/[\u007f-￿]/g, c => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`);
    case "boolean": return String(v);
    case "function": return "<function>";
    case "symbol": return "<symbol>";
  }
  if (seen.has(v)) return "<cycle>";
  seen.add(v);
  const tag = Object.prototype.toString.call(v);
  let out;
  if (tag === "[object RegExp]") out = `/${v.source}/${v.flags}`;
  else if (Array.isArray(v)) { const xs = []; for (let i = 0; i < v.length; i++) xs.push(i in v ? enc(v[i], seen) : "<hole>"); out = `[${xs.join(", ")}]`; }
  else if (tag === "[object Object]") out = `{${Object.keys(v).map(k => `${JSON.stringify(k)}: ${enc(v[k], seen)}`).join(", ")}}`;
  else out = `<${tag.slice(8, -1)}>`;
  seen.delete(v);
  return out;
}
