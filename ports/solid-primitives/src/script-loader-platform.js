import { createRenderEffect, onCleanup, runWithOwner } from "solid-js";
import { assign, isServer } from "@solidjs/web";

export function mount(props, eventName, field) {
  if (isServer) return;
  const element = document.createElement("script");
  const { src, ...attributes } = props;
  for (const [key, handler] of Object.entries(attributes)) {
    const event = eventName(key);
    if (event === undefined) continue;
    delete attributes[key];
    element.addEventListener(event, e => runWithOwner(null, () => {
      Object.defineProperties(e, {
        target: { value: element, enumerable: true },
        currentTarget: { value: element, enumerable: true },
      });
      if (Array.isArray(handler)) handler[0](handler[1], e);
      else if (typeof handler === "function") handler.call(null, e);
    }));
  }
  assign(element, attributes, true);
  createRenderEffect(typeof src === "function" ? src : () => src, value => {
    const key = field(value);
    if (element[key] === value) return;
    element[key] = value;
    document.head.appendChild(element);
  }, { transparent: true });
  onCleanup(() => {
    if (element.parentNode === document.head) element.remove();
  });
  return element;
}
