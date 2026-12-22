// E-7/8: each use of a local equation shares the first demand in this
// evaluation. No owner or subscription survives the function call.
export function local<T>(compute: () => T): () => T {
  let value: T;
  let ready = false;
  return () => {
    if (!ready) {
      value = compute();
      ready = true;
    }
    return value;
  };
}

// A calculated record has no owner. Read each field within the call
// (where its inputs track), and keep any panic on the field that caused
// it. An unrelated field can still be used. See E-9 and RG-6d.
export function localRecord(fields: Record<PropertyKey, () => unknown>) {
  const result: Record<PropertyKey, unknown> = fields;
  for (const key of Reflect.ownKeys(fields)) {
    try { result[key] = fields[key](); }
    catch (error) { Object.defineProperty(result, key, { get() { throw error; } }); }
  }
  return Object.freeze(result);
}
