import { DEV } from "solid-js";

export const own = (obj, key) =>
  obj != null && Object.prototype.hasOwnProperty.call(obj, key) ? obj[key] : undefined;
export function dictionary(value, arrays) {
  if (value == null) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || (arrays && proto === Array.prototype);
}
export const replacement = (text, key, value) =>
  text.replace(new RegExp(`{{\\s*${key}\\s*}}`, "g"), value);
export const placeholders = text => Array.from(text.matchAll(/\{\{\s*(\w+)\s*\}\}/g),
  m => ({ start: m.index, end: m.index + m[0].length, name: m[1], content: m[0] }));

// Index closing tags first to avoid rescanning the suffix for unmatched open tags.
export function tagRanges(text) {
  const closers = new Map();
  for (const m of text.matchAll(/<\/(\w+)>/g)) {
    const name = m[1];
    if (!closers.has(name)) closers.set(name, { at: [], next: 0 });
    closers.get(name).at.push(m.index);
  }
  const spans = [];
  const open = /<(\w+)>/g;
  let match;
  while ((match = open.exec(text))) {
    const name = match[1];
    const entry = closers.get(name);
    if (!entry) continue;
    while (entry.at[entry.next] < open.lastIndex) entry.next++;
    const close = entry.at[entry.next];
    if (close === undefined) continue;
    const end = close + name.length + 3;
    spans.push({ start: match.index, end, name, content: text.slice(open.lastIndex, close) });
    open.lastIndex = end;
  }
  return spans;
}
export function missingTag(tag, content) {
  if (DEV) console.warn(`[@solid-primitives/i18n] richText: no renderer for tag "<${tag}>" was provided, rendering its contents as plain text.`);
  return content;
}
export function proxy(translate, path, join) {
  const child = key => proxy(translate, join(path, key), join);
  return new Proxy(translate.bind(undefined, path), {
    get: (target, key) => typeof key === "string" ? child(key) : Reflect.get(target, key),
    has: (target, key) => typeof key === "string" || Reflect.has(target, key),
    getOwnPropertyDescriptor: (target, key) => typeof key === "string"
      ? { enumerable: true, get: () => child(key) }
      : Reflect.getOwnPropertyDescriptor(target, key),
  });
}
