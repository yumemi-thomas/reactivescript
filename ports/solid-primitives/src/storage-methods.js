import { getRequestEvent, isServer } from "@solidjs/web";

export const array = Array.isArray;
export const own = Object.hasOwn;
export const pairs = Object.entries;
export const object = Object.fromEntries;
export const plain = value => {
  if (value === null || typeof value !== "object") return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

export function clearable(storage) {
  if (typeof storage.clear !== "function") {
    storage.clear = options => {
      // A cookie written at another path may remain visible after deletion.
      // Enumerate before removing anything so it cannot stall the loop.
      const keys = new Set();
      for (let i = 0; ; i++) {
        const key = storage.key(i, options);
        if (key == null || (key === "" && !(i < storage.length)) || keys.has(key)) break;
        keys.add(key);
      }
      for (const key of keys) storage.removeItem(key, options);
    };
  }
  return storage;
}

export function configurable(storage, methods) {
  storage.withOptions = options => {
    const result = { get length() { return storage.length; }, withOptions: storage.withOptions };
    for (const key of methods) {
      if (typeof storage[key] !== "function") continue;
      result[key] = (...args) => {
        args[storage[key].length - 1] = options;
        return storage[key](...args);
      };
    }
    return result;
  };
  return storage;
}

export function fromObject(data) {
  return {
    getItem: key => Object.hasOwn(data, key) && data[key] || null,
    setItem(key, value) {
      Object.defineProperty(data, key, { value, enumerable: true, writable: true, configurable: true });
    },
    removeItem(key) { delete data[key]; },
    key: index => Object.keys(data)[index],
    get length() { return Object.keys(data).length; },
    clear() { for (const key of Object.keys(data)) delete data[key]; },
  };
}

const pending = value => typeof value?.then === "function";
// Start all reads together. Observe every failure immediately, but decide
// in storage order and resolve as soon as an earlier backend has a value.
async function ordered(results, choose) {
  const requests = results.map(result => Promise.resolve(result).then(
    value => ({ value }), error => ({ error }),
  ));
  let failure;
  for (const request of requests) {
    const result = await request;
    if (Object.hasOwn(result, "error")) failure ??= result;
    else if (choose(result.value)) return result.value;
  }
  if (failure) throw failure.error;
  return null;
}
export function storageGroup(storages, choose, maxLength) {
  function call(name, args, first = false) {
    const results = storages.map(storage => storage[name](...args));
    if (results.some(pending)) return first ? ordered(results, choose) : Promise.all(results);
    return first ? results.find(choose) : results;
  }
  return {
    getItem: key => call("getItem", [key], true),
    setItem: (key, value) => call("setItem", [key, value]),
    key: index => call("key", [index], true),
    removeItem: key => call("removeItem", [key]),
    clear: () => call("clear", []),
    get length() {
      const lengths = storages.map(storage => storage.length);
      return lengths.some(pending) ? Promise.all(lengths).then(maxLength) : maxLength(lengths);
    },
  };
}

export const dateText = value => value instanceof Date ? value.toUTCString() : String(value);
const response = options => options?.getResponseHeaders?.() ?? getRequestEvent()?.response?.headers ?? new Headers();
const setCookies = headers => headers.getSetCookie?.() ?? headers.get("Set-Cookie")?.split(/, (?=[^;, ]+=)/) ?? [];
function readCookies(options) {
  if (!isServer) return document.cookie;
  const request = options?.getRequestHeaders?.() ?? getRequestEvent()?.request?.headers;
  const jar = new Map();
  const add = text => {
    const at = text.indexOf("=");
    if (at > 0) jar.set(text.slice(0, at).trim(), text.slice(at + 1));
  };
  request?.get("Cookie")?.split(";").forEach(add);
  for (const text of setCookies(response(options))) {
    const [pair, ...attributes] = text.split(";");
    if (attributes.some(v => /^(expires=Thu, 01 Jan 1970|max-age=0$)/i.test(v.trim()))) {
      jar.delete(pair.split("=")[0].trim());
    } else add(pair);
  }
  return Array.from(jar, ([key, value]) => key + "=" + value).join("; ");
}

export function cookies(serialize) {
  const api = {
    _read: readCookies,
    _write(key, value, options) {
      const next = key + "=" + value + serialize(options);
      if (!isServer) { document.cookie = next; return; }
      const headers = response(options);
      const others = setCookies(headers).filter(cookie => !cookie.startsWith(key + "="));
      headers.delete("Set-Cookie");
      for (const cookie of [...others, next]) headers.append("Set-Cookie", cookie);
    },
    getItem(key, options) {
      const match = api._read(options).split(";").map(part => part.trim()).find(part => part.startsWith(key + "="));
      return match ? decodeURIComponent(match.slice(key.length + 1)) : null;
    },
    setItem(key, value, options) {
      api._write(key, value.replace(/[\u0080-\u{10ffff}&;%]/gu, ch => encodeURIComponent(ch)), options);
    },
    removeItem(key, options) { api._write(key, "deleted", { ...options, expires: new Date(0) }); },
    key(index, options) { return names(options)[index] ?? null; },
    getLength(options) { return names(options).length; },
    get length() { return api.getLength(); },
  };
  const names = options => api._read(options).split(";").filter(part => part.includes("=")).map(part => part.split("=")[0].trim());
  return api;
}
