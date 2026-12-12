// MO-3: sparse value semantics. An absent field has no known restrictions.
// Entries are pairs so integer keys and names like "__proto__" round-trip in source order.
import type { Region } from "./check.ts";
// A call in a function body has two independent consequences. It may run an
// effect now, and its answer may carry a callable that runs later.
export type Mode = "return" | "sync" | "await" | { catch: string[] };
type Run = [Value, Value[], Mode];
type Answer = [Value, Value[], string[], boolean]; // target, arguments, path, awaited
export type Value = {
  effect?: "action" | "io";
  pending?: true;
  fails?: string[];
  rejects?: string[];
  owned?: true;
  renders?: true;
  instantiates?: true;
  setup?: "native" | "host" | "mixed";
  needs?: string[];  // provider keys needed when a returned factory is bound
  args?: [number, number | { rest: number } | { context: string }, string[]][];  // depth, argument position or tail, selected path
  promise?: string[]; // rejection classes when this value is a promise
  runs?: Run[];
  answers?: Answer[];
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
    ...(a.setup || b.setup ? { setup: a.setup && b.setup && a.setup !== b.setup ? "mixed" : a.setup ?? b.setup } : {}),
    ...(a.needs || b.needs ? { needs: union(a.needs, b.needs) } : {}),
    ...(a.args || b.args ? { args: [...(a.args ?? []), ...(b.args ?? [])] } : {}),
    ...(a.promise || b.promise ? { promise: union(a.promise, b.promise) } : {}),
    ...(a.runs || b.runs ? { runs: [...(a.runs ?? []), ...(b.runs ?? [])] } : {}),
    ...(a.answers || b.answers ? { answers: [...(a.answers ?? []), ...(b.answers ?? [])] } : {}),
    ...(fields.size ? { fields: [...fields] } : {}),
    ...(a.result || b.result ? { result: join(a.result ?? {}, b.result ?? {}) } : {}),
    ...(a.inputs || b.inputs ? { inputs: [...(a.inputs ?? []), ...(b.inputs ?? [])] } : {}),
  };
}
export function select(v: Value, key: string): Value {
  let out: Value = {};
  if (v.args) out.args = v.args.map(([d, i, p]) => [d, i, [...p, key]]);
  if (v.answers) out.answers = v.answers.map(([f, a, path, wait]) => [f, a, [...path, key], wait]);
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
  const move = (x: Value) => shift(x, by, bound);
  if (v.runs) out.runs = v.runs.map(([f, a, m]) => [move(f), a.map(move), m]);
  if (v.answers) out.answers = v.answers.map(([f, a, p, wait]) => [move(f), a.map(move), p, wait]);
  if (v.fields) out.fields = v.fields.map(([k, f]) => [k, shift(f, by, bound)]);
  if (v.result) out.result = shift(v.result, by, bound + 1);
  return out;
}
export function publicValue(v: Value): Value {
  const { inputs, fields, result, runs, answers, ...base } = v;
  let out: Value = base;
  if (runs) out.runs = runs.map(([f, a, m]) => [publicValue(f), a.map(publicValue), m]);
  if (answers) out.answers = answers.map(([f, a, p, wait]) => [publicValue(f), a.map(publicValue), p, wait]);
  for (const [k, f] of fields ?? []) out = join(out, field(k, publicValue(f)));
  if (result) {
    const child = publicValue(result);
    if (!empty(child)) out.result = child;
  }
  return out;
}
// Substitute only the returned parts of an argument, keeping siblings independent.
type Context = (key: string) => Value;
function apply(v: Value, args: Value[], depth: number, fuel: number, budget: { left: number }, context: Context, tail?: Value): Value {
  const { args: refs, fields, result, runs, answers, ...base } = v;
  let out: Value = base;
  const sub = (x: Value) => apply(x, args, depth, fuel, budget, context, tail);
  if (runs) out.runs = runs.map(([f, a, m]) => [sub(f), a.map(sub), m]);
  for (const [f, a, path, wait] of answers ?? []) {
    const answer = invoke(sub(f), a.map(sub), "return", context, undefined, fuel - 1, budget).answer;
    out = join(out, project(wait ? awaited(answer) : answer, path));
  }
  for (const [k, child] of fields ?? []) out = join(out, field(k, sub(child)));
  if (result) {
    const nested = apply(result, args, depth + 1, fuel, budget, context, tail);
    if (!empty(nested)) out = join(out, { result: nested });
  }
  for (const [d, i, path] of refs ?? []) {
    if (d !== depth) {
      out = join(out, { args: [[d > depth ? d - 1 : d, i, path]] });
      continue;
    }
    // Keep each rest element distinct, including across returned closures.
    let arg: Value;
    if (typeof i === "number") arg = args[i] ?? {};
    else if ("context" in i) arg = context(i.context);
    else if (tail) arg = tail;
    else {
      const fields = args.slice(i.rest).map((v, k): [string, Value] => [String(k), v]).filter(([, v]) => !empty(v));
      arg = fields.length ? { fields } : {};
    }
    out = join(out, shift(project(arg, path), depth));
  }
  return out;
}
// Preserve the await across substitution of an as-yet unknown callback.
export function awaited(v: Value): Value {
  const { promise, ...answer } = v;
  if (v.answers) answer.answers = v.answers.map(([f, a, path]) => [f, a, path, true]);
  return answer;
}

// Instantiate the callback obligations separately from the returned value.
// Only unresolved targets cross another function boundary. An inner synchronous
// consumer (e.g. a comparator) cannot be made async by awaiting the outer call.
export function invoke(f: Value, args: Value[], mode: Mode, context: Context = () => ({}), tail?: Value, fuel = 32, budget = { left: 1024 }): { answer: Value; effects: Value } {
  // Bound both depth and total work for recursive self-application.
  if (!fuel || budget.left-- <= 0) return { answer: { effect: "io" }, effects: { effect: "io" } };
  const { runs, ...result } = f.result ? apply(f.result, args, 0, fuel, budget, context, tail) : {};
  let answer: Value = result;
  let effects: Value = {};
  if (f.effect) effects.effect = f.effect;
  if (f.instantiates || f.setup) effects.instantiates = true;
  if (f.inputs) effects.inputs = f.inputs;
  if (result.pending) effects.pending = true;
  if (result.fails) effects.fails = result.fails;
  if (answer.promise) {
    if (mode === "sync") effects.promise = answer.promise;
    if (mode === "await") effects.fails = union(effects.fails, answer.promise);
    if (mode === "return") effects.rejects = answer.promise;
  }
  if (f.args || f.answers) {
    const target: Value = { ...(f.args && { args: f.args }), ...(f.answers && { answers: f.answers }) };
    answer = join(answer, { answers: [[target, args, [], false]] });
    effects.runs = [[target, args, mode]];
  }
  for (const [target, actual, usage] of runs ?? []) {
    const nested = invoke(target, actual, usage === "return" ? mode : usage, context, undefined, fuel - 1, budget);
    effects = join(effects, nested.effects);
  }
  if (typeof mode === "object") {
    const uncaught = union(effects.fails, answer.promise).filter(c => mode.catch.length && (c === "Error" || !mode.catch.includes(c)));
    if (uncaught.length) effects.fails = uncaught;
    else delete effects.fails;
  }
  return { answer, effects };
}

// Model synchronous collection calls with the same substitution as user helpers.
export function collection(name: string, xs: Value, callback: Value, initial?: Value) {
  const item = select(xs, "*");
  const fold = name === "reduce" || name === "reduceRight";
  const compare = name === "sort" || name === "toSorted";
  const args = fold ? [initial ?? item, item, {}, xs] : compare ? [item, item] : [item, {}, xs];
  const { answer: mapped, effects } = invoke(callback, args, "sync");
  let answer: Value = {};
  if (name === "map" || name === "flatMap") answer = field("*", name === "map" ? mapped : join(mapped, select(mapped, "*")));
  if (compare || name === "filter") answer = field("*", item);
  if (name === "find" || name === "findLast") answer = item;
  if (fold) answer = join(args[0], mapped);
  return { answer, effects };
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
  const index = (n: unknown) => typeof n === "number" && Number.isSafeInteger(n) && n >= 0;
  const argument = (x: unknown) => index(x) || (!!x && typeof x === "object" && Object.keys(x).length === 1 &&
    (("rest" in x && index(x.rest)) || ("context" in x && typeof x.context === "string" && x.context.includes("#"))));
  const strings = (x: unknown) => Array.isArray(x) && x.every(k => typeof k === "string");
  for (const [key, x] of Object.entries(raw)) {
    if (key === "setup" && (x === "native" || x === "host" || x === "mixed")) continue;
    if (key === "effect" && (x === "action" || x === "io")) continue;
    if (["owned", "renders", "pending", "instantiates"].includes(key) && x === true) continue;
    if (["fails", "rejects", "promise", "needs"].includes(key) && strings(x)) continue;
    if (key === "args" && Array.isArray(x) && x.every(a => Array.isArray(a) && a.length === 3 && index(a[0]) && argument(a[1]) && strings(a[2]))) continue;
    if ((key === "runs" || key === "answers") && Array.isArray(x)) {
      for (const call of x) {
        if (!Array.isArray(call) || !Array.isArray(call[1])) fail("callback signature");
        const mode = call[2];
        if (key === "runs") {
          const caught = mode && typeof mode === "object" && Object.keys(mode).length === 1 && strings(mode.catch);
          if (call.length !== 3 || !(caught || ["return", "sync", "await"].includes(mode))) fail("callback mode");
        } else if (call.length !== 4 || !strings(mode) || typeof call[3] !== "boolean") fail("callback answer");
        decode(call[0], fail, depth + 1);
        for (const arg of call[1]) decode(arg, fail, depth + 1);
      }
      continue;
    }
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
