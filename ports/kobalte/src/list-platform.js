// JavaScript boundaries for Kobalte Listbox. Collections expose the JS
// iterable protocol and a Map lookup. DOM navigation needs actual geometry.
// Portions based on React Spectrum. Apache-2.0, Copyright 2020 Adobe.
export function attribute(value, by, field) {
  if (value == null) return;
  return typeof by === "function" ? by(value) : value[by ?? field];
}
export function unpack(value, getter) {
  const primitive = typeof value === "string" || typeof value === "number";
  const children = !primitive && getter != null ? attribute(value, getter) : undefined;
  return children == null ? { type: "item", value, primitive } : { type: "section", value, children };
}

export function materialize(data) {
  let index = 0;
  const nodes = data.map((item, position) => ({
    ...item, index: item.type === "item" ? index++ : position,
    prevKey: data[position - 1]?.key, nextKey: data[position + 1]?.key,
  }));
  const keyed = new Map(nodes.map(node => [node.key, node]));
  const collection = {
    [Symbol.iterator]: () => nodes[Symbol.iterator](),
    getSize: () => keyed.size, getKeys: () => keyed.keys(),
    getItem: key => keyed.get(key), at: n => nodes[n],
    getKeyBefore: key => keyed.get(key)?.prevKey,
    getKeyAfter: key => keyed.get(key)?.nextKey,
    getFirstKey: () => nodes[0]?.key, getLastKey: () => nodes.at(-1)?.key,
  };
  return { collection, nodes, count: index };
}

export const keysOf = iterable => iterable == null ? undefined : [...new Set(iterable)];
export const selectionSet = keys => new Set(keys);
export const searchCollator = lang => new Intl.Collator(lang, { usage: "search", sensitivity: "base" });
export const printable = key => key.length === 1 || !/^[A-Z]/i.test(key);
export const safariMac = () => typeof navigator !== "undefined" &&
  /Mac/.test(navigator.platform) && /AppleWebKit/.test(navigator.userAgent) && !/Chrome|Chromium/.test(navigator.userAgent);

function item(root, key) {
  return [...root.querySelectorAll("[role=option][data-key]")].find(node => node.dataset.key === key);
}
export function moveTo(root, key, virtual, scroll) {
  const target = item(root, key);
  if (!target) return;
  if (!virtual) target.focus({ preventScroll: true });
  const parent = scroll ?? root;
  const rect = target.getBoundingClientRect();
  const box = parent.getBoundingClientRect();
  if (rect.top < box.top) parent.scrollTop -= box.top - rect.top;
  else if (rect.bottom > box.bottom) parent.scrollTop += rect.bottom - box.bottom;
}

export function pageKey(root, keys, current, direction) {
  let index = keys.indexOf(current);
  const origin = item(root, current);
  if (!origin) return;
  const limit = origin.offsetTop + direction * (root.offsetHeight - origin.offsetHeight);
  while (keys[index + direction] != null) {
    const row = item(root, keys[index]);
    if (!row || (direction < 0 ? row.offsetTop <= limit : row.offsetTop >= limit)) break;
    index += direction;
  }
  return keys[index];
}
