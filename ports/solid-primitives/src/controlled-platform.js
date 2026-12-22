import { createSignal } from "solid-js";

export const entries = Object.entries;
export const array = Array.isArray;
export function one(name, input, describe, bool, number, range, string, select) {
  const spec = describe(input);
  if (spec.value == null) throw new Error("cannot get type for Prop " + name);
  const [value, setValue] = createSignal(spec.value, { name, ownedWrite: true });
  const render = { boolean: bool, number, range, string }[spec.type] ?? select;
  return [value, setValue, () => render({ ...spec, value, setValue, name })];
}

// The keys and arity of this tuple of controls are known only at runtime.
export function many(inputs, setter, ...factory) {
  const props = {};
  const fields = [];
  for (const [name, options] of entries(inputs)) {
    const [read, write, render] = one(name, options, ...factory);
    props[name] = read;
    props[setter(name)] = write;
    fields.push(render());
  }
  return [props, fields];
}
