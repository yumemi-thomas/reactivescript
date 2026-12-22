import { createSignal } from "solid-js";
import { isServer } from "@solidjs/web";
import { bind, managed, read } from "./focus-platform.js";

const registry = new Map();
const originals = new WeakMap();
const empty = {
  active() {}, items: () => [], setActive: () => false, focus() {},
  focusNext() {}, focusPrevious() {}, focusFirst() {}, focusLast() {}, refresh() {}, dispose() {},
};

function owner(element) {
  for (let parent = element.parentElement; parent; parent = parent.parentElement) {
    if (registry.has(parent)) return parent;
  }
}
function refreshParents(root) {
  for (const [el, refresh] of registry) if (el !== root && el.contains(root)) refresh();
}
function rtl(el) {
  const dir = el.closest("[dir]")?.getAttribute("dir");
  if (dir === "rtl" || dir === "ltr") return dir === "rtl";
  return el.ownerDocument.defaultView?.getComputedStyle(el).direction === "rtl";
}

// The DOM owns the live collection. Save tabindex before changing it and
// explicitly transfer ownership when a nested scope takes over a subtree.
function scope(root, selector, options, logic, onChange) {
  if (isServer) return empty;
  let known = [];
  let active;
  let index = 0;
  let disposed = false;
  const collect = () => Array.from(root.querySelectorAll(selector)).filter(el => owner(el) === root);
  const enabled = el => logic.allowed(el, read(options.skipDisabled) !== false);
  function set(item) {
    const changed = item !== active;
    active = item;
    if (item) index = known.indexOf(item);
    for (const el of known) {
      const value = el === item ? "0" : "-1";
      if (el.getAttribute("tabindex") !== value) el.setAttribute("tabindex", value);
    }
    if (changed) onChange?.(item);
  }
  function refresh() {
    if (disposed) return;
    known = collect();
    for (const el of known) if (!originals.has(el)) originals.set(el, el.getAttribute("tabindex"));
    set(logic.elect(known, active, index, enabled, options.initialActive));
  }
  function itemOf(target) {
    for (let el = target; el && el !== root; el = el.parentElement) {
      if (known.includes(el)) return el;
    }
  }
  const current = () => itemOf(root.ownerDocument.activeElement) ?? active;
  function focus(item) {
    if (item) {
      set(item);
      item.focus();
    }
    return item;
  }
  function go(direction, from = current()) {
    const items = collect().filter(el => enabled(el) || el === from);
    const next = logic.step(items, from, direction, !!read(options.loop));
    return next === from && direction !== "focusFirst" && direction !== "focusLast" ? from : focus(next);
  }
  registry.set(root, refresh);
  refresh();
  refreshParents(root);
  const stopFocus = bind(root, "focusin", event => {
    const item = itemOf(event.target);
    if (item && enabled(item)) set(item);
  });
  const stopKey = bind(root, "keydown", event => {
    if (read(options.keyboardNavigation) === false) return;
    const item = itemOf(event.target);
    if (!item) return;
    const direction = logic.command(event, read(options.orientation), read(options.textDirection) ?? (rtl(root) ? "rtl" : "ltr"));
    if (direction) {
      event.preventDefault();
      go(direction, item);
    }
  });
  const observer = new MutationObserver(refresh);
  observer.observe(root, {
    subtree: true, childList: true, attributes: true,
    attributeFilter: ["disabled", "aria-disabled", "hidden", "inert", "style", "class"],
  });
  function dispose() {
    if (disposed) return;
    disposed = true;
    stopFocus();
    stopKey();
    observer.disconnect();
    for (const element of known) {
      const value = originals.get(element);
      if (value === null) element.removeAttribute("tabindex");
      else if (value !== undefined) element.setAttribute("tabindex", value);
      originals.delete(element);
    }
    known = [];
    active = undefined;
    registry.delete(root);
    refreshParents(root);
  }
  return {
    active: () => active, items: collect, refresh, dispose,
    setActive(el, move) {
      if (!known.includes(el) || !enabled(el)) return false;
      if (move) focus(el);
      else set(el);
      return true;
    },
    focus: () => focus(current()), focusNext: () => go("focusNext"),
    focusPrevious: () => go("focusPrevious"), focusFirst: () => go("focusFirst"), focusLast: () => go("focusLast"),
  };
}

export function direct(root, selector, options, logic) {
  const result = scope(root, selector, options, logic, options.onActiveChange);
  if (!isServer) managed(result.dispose);
  return result;
}
export function controller(options, logic) {
  const [active, set] = createSignal(undefined, { ownedWrite: true });
  let current = empty;
  const api = { active };
  for (const key of Object.keys(empty)) {
    if (key !== "active" && key !== "dispose") api[key] = (...args) => current[key](...args);
  }
  return {
    api,
    mount(root, selector) {
      if (!root) {
        set(undefined);
        return;
      }
      current = scope(root, selector, options, logic, set);
      set(current.active());
      return () => { current.dispose(); current = empty; };
    },
  };
}
