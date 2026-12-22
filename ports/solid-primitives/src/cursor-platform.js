import { createSignal, runWithOwner } from "solid-js";
import { isServer } from "@solidjs/web";

export const body = () => isServer ? undefined : document.body;
export function apply(node, cursor) {
  if (isServer || !node) return () => {};
  const { style } = node;
  const previous = style.getPropertyValue("cursor"), priority = style.getPropertyPriority("cursor");
  style.setProperty("cursor", cursor, "important");
  return () => {
    if (previous) style.setProperty("cursor", previous, priority);
    else style.removeProperty("cursor");
  };
}
export const immediate = apply;
export function restoreAll(nodes, cursor) {
  const operations = nodes.map(node => apply(node, cursor)).reverse();
  return () => operations.forEach(restore => restore());
}
export function bindPointer(element, update) {
  const down = () => runWithOwner(null, () => update(true));
  const up = () => runWithOwner(null, () => update(false));
  const doc = element.ownerDocument;
  element.addEventListener("pointerdown", down);
  doc.addEventListener("pointerup", up);
  doc.addEventListener("pointercancel", up);
  return () => {
    element.removeEventListener("pointerdown", down);
    doc.removeEventListener("pointerup", up);
    doc.removeEventListener("pointercancel", up);
  };
}
export function collect() {
  const [elements, set] = createSignal([], { ownedWrite: true });
  return { elements, attach(node) {
    if (isServer) return () => {};
    set(items => [...items, node]);
    return () => set(items => items.filter(el => node !== el));
  } };
}
