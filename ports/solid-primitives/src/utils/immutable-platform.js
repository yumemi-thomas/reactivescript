export function set(copy, key, value) {
  Object.defineProperty(copy, key, { value, writable: true, enumerable: true, configurable: true });
  return copy;
}
export function mutate(copy, write) { write(copy); return copy; }
export function spliced(copy, start, count, items) {
  copy.splice(start, count, ...items);
  return copy;
}
export const present = (obj, key) => key in obj;
export const fields = value => Reflect.ownKeys(value).filter(key => Object.prototype.propertyIsEnumerable.call(value, key));
export const from = Object.fromEntries;
export const array = Array.isArray;
export const callable = value => typeof value === "function";
export const pow = Math.pow;
