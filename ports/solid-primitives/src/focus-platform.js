export function walk(root, from, filter) {
  const doc = root.ownerDocument;
  const flags = doc.defaultView?.NodeFilter ?? NodeFilter;
  const walker = doc.createTreeWalker(root, flags.SHOW_ELEMENT, {
    acceptNode(node) {
      const result = filter(node, walker.currentNode);
      return result > 0 ? flags.FILTER_ACCEPT : result < 0 ? flags.FILTER_REJECT : flags.FILTER_SKIP;
    },
  });
  if (from) walker.currentNode = from;
  return walker;
}

export function displayed(element) {
  if (!element.style) return false;
  const visible = style => style.display !== "none" && style.visibility !== "hidden" && style.visibility !== "collapse";
  const win = element.ownerDocument.defaultView;
  return visible(element.style) && (!win || visible(win.getComputedStyle(element)));
}
export const radio = node => node?.tagName === "INPUT" && node.type === "radio";
export const siblings = el => !el.name ? [el] :
  Array.from(el.ownerDocument.querySelectorAll('input[type="radio"]')).filter(
    node => node.name === el.name && node.form === el.form,
  );

import { createSignal, getOwner, onCleanup, onSettled, runWithOwner } from "solid-js";
import { isServer } from "@solidjs/web";

export const read = value => isServer ? undefined : typeof value === "function" ? value() : value;
export const element = target => target?.nodeType === 1 ? target : undefined;
export const typeOfInput = node => node.type;
export const managed = clear => {
  if (getOwner()) onCleanup(clear);
  return clear;
};
const noop = () => {};
export function bind(target, type, handle, capture = false) {
  const callback = event => runWithOwner(null, () => handle(event));
  target.addEventListener(type, callback, capture);
  return () => target.removeEventListener(type, callback, capture);
}
export function deferFocus(el) {
  const id = setTimeout(() => el.focus());
  return () => clearTimeout(id);
}
export function directive(accept) {
  let el;
  onSettled(() => {
    if (el && accept(el)) return deferFocus(el);
  });
  return next => { el = next; };
}
function listen(el, callback, capture) {
  const blur = bind(el, "blur", () => callback(false), capture);
  const focus = bind(el, "focus", () => callback(true), capture);
  return () => { focus(); blur(); };
}
export function focusListeners(el, change, capture) {
  return isServer ? noop : managed(listen(el, change, capture));
}
export function focusState() {
  const [active, setActive] = createSignal(false, { ownedWrite: true });
  const [revision, refresh] = createSignal(0, { ownedWrite: true });
  let retried = false;
  return {
    get active() { return active(); },
    get revision() { return revision(); },
    attach(tracked, current) {
      // A plain JSX ref may have been assigned after the tracked read.
      if (current !== tracked && !retried) {
        retried = true;
        refresh(n => n + 1);
      } else if (current === tracked) retried = false;
      setActive(!!current && current.ownerDocument.activeElement === current);
      if (current) return listen(current, setActive, true);
    },
  };
}

function pressListeners(el, keep) {
  const handle = event => {
    const target = element(event.target);
    if (target && keep(event, target, el.ownerDocument.activeElement)) event.preventDefault();
  };
  const pointer = bind(el, "pointerdown", handle);
  const mouse = bind(el, "mousedown", handle);
  return () => { pointer(); mouse(); };
}
export function press(el, keep) {
  return isServer ? noop : managed(pressListeners(el, keep));
}
export function pressRef(keep) {
  if (isServer) return noop;
  const cleanups = [];
  onCleanup(() => cleanups.splice(0).forEach(clear => clear()));
  return el => { cleanups.push(pressListeners(el, keep)); };
}

function last(walker) {
  let result;
  for (let child; (child = walker.lastChild());) result = child;
  return result;
}

export function group(ref, defaults, build) {
  function move(direction, options = {}) {
    const root = read(ref);
    if (!root) return;
    const base = read(defaults) ?? {};
    const walker = build(root, {
      tabbable: options.tabbable ?? base.tabbable,
      accept: options.accept ?? base.accept,
    });
    const from = options.from ?? base.from ?? root.ownerDocument.activeElement;
    const within = from && root.contains(from);
    const wrap = options.wrap ?? base.wrap;
    if ((direction === "next" || direction === "previous") && within) walker.currentNode = from;
    const prev = direction === "previous";
    let target = direction === "last" || (prev && !within) ? last(walker) :
      prev ? walker.previousNode() : walker.nextNode();
    if (!target && wrap) {
      walker.currentNode = root;
      target = prev ? last(walker) : walker.nextNode();
    }
    if (target) {
      try { target.focus({ preventScroll: false }); } catch { /* An SVG node may lack focus(). */ }
    }
    return target ?? undefined;
  }
  return {
    focusNext: options => move("next", options),
    focusPrevious: options => move("previous", options),
    focusFirst: options => move("first", options),
    focusLast: options => move("last", options),
  };
}

export function groupKeys(root, commands, key) {
  return bind(root, "keydown", event => {
    const direction = key(event, root.contains(root.ownerDocument.activeElement));
    if (!direction) return;
    const tab = event.key.toLowerCase() === "tab";
    const target = commands[direction]({ from: element(event.target), wrap: tab ? false : undefined });
    if (!tab || target) event.preventDefault();
  });
}

function paint(callback) {
  if (typeof requestAnimationFrame === "function") requestAnimationFrame(() => requestAnimationFrame(callback));
}
function focusEvent(root, target, name, handler) {
  if (!target) return;
  if (handler) {
    const event = new CustomEvent(name, { cancelable: true });
    const off = bind(root, name, handler);
    try { root.dispatchEvent(event); } finally { off(); }
    if (event.defaultPrevented) return;
  }
  target.focus();
}

export function restore(root, resolve, onFinal, enabled, name) {
  const original = document.activeElement;
  return () => paint(() => {
    if (enabled()) focusEvent(root() ?? document.body, resolve() ?? original, name, onFinal);
  });
}

export function trap(root, watch, targets, first, initial, final, restoreEnabled, onFinal) {
  const release = restore(() => root, final, onFinal, restoreEnabled, "focusTrap.finalFocus");
  let els;
  let stop = noop;
  let disposed = false;
  function refresh() {
    stop();
    els = targets(Array.from(root.querySelectorAll("a[href],button,input,textarea,select,details,[tabindex]")));
    if (!els.length) {
      stop = bind(document, "keydown", e => { if (e.key === "Tab") e.preventDefault(); });
      return;
    }
    const wrap = (edge, reverse, target) => bind(edge, "keydown", e => {
      if (e.key === "Tab" && e.shiftKey === reverse) {
        e.preventDefault();
        target.focus();
      }
    });
    const back = wrap(els[0], true, els.at(-1));
    const forward = wrap(els.at(-1), false, els[0]);
    stop = () => { back(); forward(); };
  }
  const activate = () => paint(() => {
    if (!disposed) focusEvent(root, first() ?? els[0] ?? root, "focusTrap.initialFocus", initial);
  });
  refresh();
  activate();
  const observer = new MutationObserver(() => paint(() => {
    if (disposed) return;
    refresh();
    if (!document.activeElement || document.activeElement === document.body) activate();
  }));
  if (watch) observer.observe(root, { subtree: true, childList: true, attributes: true, attributeFilter: ["tabindex"] });
  return () => { disposed = true; observer.disconnect(); stop(); release(); };
}
