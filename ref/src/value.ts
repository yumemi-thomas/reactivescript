// MO-3: sparse value semantics. An absent field has no known restrictions.
// Entries are pairs so integer keys and names like "__proto__" round-trip in source order.
import type { Region } from "./check.ts";
export type Value = {
  effect?: "action" | "io";
  pending?: true;
  fails?: string[];
  rejects?: string[];
  owned?: true;
  renders?: true;
  instantiates?: true;
  args?: [number, number, string[]][];  // enclosing call depth, argument index, selected path
  fields?: [string, Value][];
  result?: Value;
  // Lexical identities stay in the checker. Its application pass discharges these.
  inputs?: [Region, string[]][];
};
const union = (a: string[] = [], b: string[] = []) => [...new Set([...a, ...b])];
export const empty = (v: Value) => !Object.keys(v).length;
export const field = (key: string, v: Value): Value => empty(v) ? {} : { fields: [[key, v]] };
export function join(a: Value, b: Value): Value {
  if (empty(a)) return b;
  if (empty(b)) return a;
  const fields = new Map(a.fields);
  for (const [k, v] of b.fields ?? []) fields.set(k, join(fields.get(k) ?? {}, v));
  const effect = a.effect === "action" ? a.effect : b.effect ?? a.effect;
  return {
    ...(effect && { effect }),
    ...(a.pending || b.pending ? { pending: true } : {}),
    ...(a.fails || b.fails ? { fails: union(a.fails, b.fails) } : {}),
    ...(a.rejects || b.rejects ? { rejects: union(a.rejects, b.rejects) } : {}),
    ...(a.owned || b.owned ? { owned: true } : {}),
    ...(a.renders || b.renders ? { renders: true } : {}),
    ...(a.instantiates || b.instantiates ? { instantiates: true } : {}),
    ...(a.args || b.args ? { args: [...(a.args ?? []), ...(b.args ?? [])] } : {}),
    ...(fields.size ? { fields: [...fields] } : {}),
    ...(a.result || b.result ? { result: join(a.result ?? {}, b.result ?? {}) } : {}),
    ...(a.inputs || b.inputs ? { inputs: [...(a.inputs ?? []), ...(b.inputs ?? [])] } : {}),
  };
}
export function select(v: Value, key: string): Value {
  let out: Value = {};
  if (v.args) out.args = v.args.map(([d, i, p]) => [d, i, [...p, key]]);
  if (v.inputs) out.inputs = v.inputs.map(([r, p]) => [r, [...p, key]]);
  for (const [k, f] of v.fields ?? []) if (k === key || k === "*" || key === "*") out = join(out, f);
  return out;
}
export function project(v: Value, path: string[]): Value {
  for (const k of path) {
    if (k === "**") {
      let all = v;
      for (const [, f] of v.fields ?? []) all = join(all, project(f, ["**"]));
      return all;
    }
    v = select(v, k);
  }
  return v;
}
// A value moved under a returned closure keeps references to its outer parameters.
// References bound by a callable inside the value itself keep their original depth.
function shift(v: Value, by: number, bound = 0): Value {
  if (!by) return v;
  const out = { ...v };
  if (v.args) out.args = v.args.map(([d, i, p]) => [d < bound ? d : d + by, i, p]);
  if (v.fields) out.fields = v.fields.map(([k, f]) => [k, shift(f, by, bound)]);
  if (v.result) out.result = shift(v.result, by, bound + 1);
  return out;
}
export function publicValue(v: Value): Value {
  const { inputs, fields, result, ...base } = v;
  let out: Value = base;
  for (const [k, f] of fields ?? []) out = join(out, field(k, publicValue(f)));
  if (result) {
    const child = publicValue(result);
    if (!empty(child)) out.result = child;
  }
  return out;
}
// Substitute only the returned parts of an argument, keeping siblings independent.
export function apply(v: Value, args: Value[], depth = 0): Value {
  const { args: refs, fields, result, ...base } = v;
  let out: Value = base;
  for (const [k, child] of fields ?? []) out = join(out, field(k, apply(child, args, depth)));
  if (result) {
    const nested = apply(result, args, depth + 1);
    if (!empty(nested)) out = join(out, { result: nested });
  }
  for (const [d, i, path] of refs ?? []) {
    if (d === depth) out = join(out, shift(project(args[i] ?? {}, path), depth));
    else out = join(out, { args: [[d > depth ? d - 1 : d, i, path]] });
  }
  return out;
}
export function paths(v: Value, effect: Value["effect"]): string[][] {
  const out: string[][] = v.effect === effect ? [[]] : [];
  for (const [k, f] of v.fields ?? []) for (const p of paths(f, effect)) out.push([k, ...p]);
  return out;
}
export function at(path: string[], value: Value): Value {
  return path.reduceRight((v, k) => field(k, v), value);
}
export function legacy(actions: string[][]): Value {
  return actions.reduce<Value>((v, p) => join(v, at(p, { effect: "action" })), {});
}

export function decode(raw: unknown, fail: (s: string) => never, depth = 0): Value {
  if (depth > 64 || !raw || typeof raw !== "object" || Array.isArray(raw)) return fail("value signature");
  const strings = (x: unknown) => Array.isArray(x) && x.every(k => typeof k === "string");
  for (const [key, x] of Object.entries(raw)) {
    if (key === "effect" && (x === "action" || x === "io")) continue;
    if (["owned", "renders", "pending", "instantiates"].includes(key) && x === true) continue;
    if (["fails", "rejects"].includes(key) && strings(x)) continue;
    if (key === "args" && Array.isArray(x) && x.every(a => Array.isArray(a) && a.length === 3 && a.slice(0, 2).every(n => Number.isSafeInteger(n) && n >= 0) && strings(a[2]))) continue;
    if (key === "fields" && Array.isArray(x)) {
      for (const f of x) {
        if (!Array.isArray(f) || f.length !== 2 || typeof f[0] !== "string") fail("value field");
        decode(f[1], fail, depth + 1);
      }
      continue;
    }
    if (key === "result") { decode(x, fail, depth + 1); continue; }
    fail("value signature");
  }
  return raw as Value;
}

export function hasOwned(v: Value): boolean {
  return !!v.owned || !!v.fields?.some(([, f]) => hasOwned(f));
}
export function hasRenders(v: Value): boolean {
  return !!v.renders || !!v.fields?.some(([, f]) => hasRenders(f));
}
