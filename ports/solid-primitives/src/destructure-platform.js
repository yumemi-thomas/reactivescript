import { createMemo, runWithOwner, getOwner } from "solid-js";

export function connect({ access, recordValue, shouldMemo }) {
  const isReactiveObject = (value) => recordValue(value);
  function createProxyCache(obj, get) {
    return new Proxy(
      {},
      {
        get: (target, key) => {
          if (key === Symbol.iterator || key === "length") return Reflect.get(obj, key);
          const saved = Reflect.get(target, key);
          if (saved) return saved;
          const value = get(key);
          Reflect.set(target, key, value);
          return value;
        },
        set: () => false,
      },
    );
  }
  function destructure(source, options) {
    const config = options ?? {};
    const memo = shouldMemo(config, source);
    const getter =
      typeof source === "function" ? (key) => () => source()[key] : (key) => () => source[key];
    const obj = access(source);
    if (config.lazy) {
      const owner = getOwner();
      return createProxyCache(obj, (key) => {
        const calc = getter(key);
        if (config.deep && isReactiveObject(obj[key]))
          return runWithOwner(owner, () => destructure(calc, { ...config, memo }));
        return memo ? runWithOwner(owner, () => createMemo(calc, options)) : calc;
      });
    }
    const result = Array.isArray(obj) ? [] : {};
    for (const [key, value] of Object.entries(obj)) {
      const calc = getter(key);
      if (config.deep && isReactiveObject(value)) result[key] = destructure(calc, { ...config, memo });
      else result[key] = memo ? createMemo(calc, options) : calc;
    }
    return result;
  }
  return {
    destructure,
  };
}
