import { onCleanup } from "solid-js";
import { isServer } from "@solidjs/web";
import { listen } from "./event-platform.js";
export { bindInert, hide, hide as hideNow, inert } from "./inert.js";
export const absolute = Math.abs;
export const mac = () => !isServer && /mac/i.test(navigator.userAgentData?.platform || navigator.userAgent);
export function shadowHost(node) {
  const root = node.getRootNode();
  return root.nodeType === 11 && root.host?.nodeType === 1 ? root.host : null;
}

const noop = () => {};
function origin(event) {
  const path = event.composedPath?.() ?? [], target = path[0] ?? event.target;
  return target?.nodeType === 1 ? { path, target } : undefined;
}
function report(target, event, pointer, contextMenu, options) {
  const name = pointer ? "interactOutside.pointerDownOutside" : "interactOutside.focusOutside";
  const specific = pointer ? options.onPointerDownOutside : options.onFocusOutside;
  target.addEventListener(name, custom => {
    if (!custom.defaultPrevented) specific?.(custom);
    if (!custom.defaultPrevented) options.onInteractOutside?.(custom);
  }, { once: true });
  const Custom = target.ownerDocument.defaultView?.CustomEvent ?? CustomEvent;
  target.dispatchEvent(new Custom(name, {
    cancelable: true, bubbles: false, detail: { originalEvent: event, isContextMenu: contextMenu },
  }));
}
export function connectOutside(element, options, rules) {
  if (isServer) return noop;
  let doc, press, expiry;
  const off = [];
  const drop = () => {
    window.clearTimeout(expiry);
    press = undefined;
  };
  const send = (event, source, pointer) => {
    const target = rules.outside(element, doc, source, options);
    if (target) report(target, event, pointer, pointer && rules.contextMenu(event), options);
  };
  const same = event => press && event.pointerId === press.event.pointerId;
  const callbacks = {
    pointerdown(event) {
      const source = origin(event);
      if (event.pointerType !== "touch") return send(event, source, true);
      drop();
      press = { event, source };
    },
    focusin(event) { send(event, origin(event), false); },
    click(event) {
      const saved = press;
      drop();
      if (saved && (saved.source?.target === event.target || rules.near(saved.event, event))) {
        send(saved.event, saved.source, true);
      }
    },
    pointermove(event) { if (same(event) && !rules.near(press.event, event)) drop(); },
    pointerup(event) {
      if (!same(event)) return;
      window.clearTimeout(expiry);
      expiry = window.setTimeout(drop, rules.expiry);
    },
    pointercancel(event) { if (same(event)) drop(); },
    touchcancel: drop, keydown: drop,
  };
  // Give portals a chance to adopt the element before reading its document.
  const pending = window.setTimeout(() => {
    doc = element.ownerDocument;
    for (const [name, fn] of Object.entries(callbacks)) off.push(listen(doc, name, fn, name !== "click"));
  }, 0);
  return () => {
    window.clearTimeout(pending);
    drop();
    off.splice(0).forEach(remove => remove());
  };
}
export const watch = connectOutside;
export function directive(options, rules) {
  let clear = noop;
  onCleanup(() => clear());
  return element => {
    clear();
    clear = connectOutside(element, options, rules);
  };
}
