import { $PROXY, createMemo, merge } from "solid-js";

// Solid's read-only props protocol, also used by merge().
const accept = () => true;
export const traps = {
  get: (target, key, receiver) => key === $PROXY ? receiver : target.get(key),
  has: (target, key) => target.has(key),
  ownKeys: target => target.keys(),
  set: accept,
  deleteProperty: accept,
  getOwnPropertyDescriptor: (target, key) => ({
    configurable: true, enumerable: true, get: () => target.get(key), set: accept,
  }),
};
export const view = (get, has, keys) => new Proxy({ get, has, keys }, traps);
export const merged = sources => merge(...sources);
export const memo = compute => createMemo(compute, { equals: false });
export const dictionary = () => Object.create(null);
export const bind = (callback, arg) => callback.bind(undefined, arg);
export function enumerableKeys(obj) {
  const keys = [];
  for (const key in obj) keys.push(key);
  return keys;
}

// Scan from the end to avoid backtracking over long invalid declarations.
export function trailingName(text) {
  let start = text.length;
  while (start && /[\w-]/.test(text[start - 1])) start--;
  return text.slice(start);
}
export const stripHyphens = name => name.replace(/^-+/, "");
