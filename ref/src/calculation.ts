import { factoryFields, type Decl, type Expr } from "./ast.ts";
import { local, localRecord } from "../compile/local.ts";

class Local {
  read: () => unknown;
  constructor(read: () => unknown) { this.read = local(read); }
}

export const localValue = (x: unknown) => x instanceof Local ? x.read() : x;

/** The declaration a function value was read from: one function, however often its name is read. */
const declared = new WeakMap<object, object>();
export const functionId = (f: unknown): unknown => typeof f === "function" ? declared.get(f) ?? f : f;
export function calculation(f: Extract<Decl, { k: "fn" }>, evaluate: (e: Expr, env: Map<string, unknown>) => unknown) {
  const run = (...args: unknown[]) => {
    const env = new Map<string, unknown>();
    f.params.forEach((p, i) => env.set(p.name, p.rest ? args.slice(i) : args[i]));
    for (const d of f.decls) if (d.k === "eq") env.set(d.name, new Local(() => evaluate(d.e, env)));
    if (f.decls.length && f.tail.k === "rec" && factoryFields(f.tail)) {
      const fields: Record<PropertyKey, () => unknown> = {};
      for (const x of f.tail.fields) if (!("spread" in x)) {
        const key = x.computed ? evaluate(x.computed, env) as PropertyKey : x.key;
        fields[key] = () => evaluate(x.v, env);
      }
      return localRecord(fields);
    }
    return evaluate(f.tail, env);
  };
  declared.set(run, f);
  return run;
}
