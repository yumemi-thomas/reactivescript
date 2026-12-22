// DOM adapter for interaction.rx. Counts are shared by copies of this package
// so closing one portal cannot undo another copy's hold on the same element.
import { onCleanup } from "solid-js";
import { isServer } from "@solidjs/web";

const noop = () => {};
const many = value => (Array.isArray(value) ? value : [value]).filter(Boolean);
const find = (root, selector) => selector ? Array.from(root.querySelectorAll(selector)) : [];
function registry(name) {
  return globalThis[Symbol.for("@rx-ports/interaction:" + name)] ??= {
    aria: new WeakMap(), inert: new WeakMap(), stack: [],
  };
}

// Each layer owns a release function for every change it participates in.
// Leave anything the caller already set alone, including native inert.
function hold(map, node, present, change) {
  let entry = map.get(node);
  if (!entry) {
    if (present) return;
    entry = { undo: change(), count: 0 };
    map.set(node, entry);
  }
  ++entry.count;
  return () => {
    if (--entry.count === 0) {
      map.delete(node);
      entry.undo();
    }
  };
}
function set(node, name, value) {
  const previous = node.getAttribute(name);
  node.setAttribute(name, value);
  return () => previous == null ? node.removeAttribute(name) : node.setAttribute(name, previous);
}
const ariaHidden = (aria, node) => hold(aria, node, node.getAttribute("aria-hidden") === "true",
  () => set(node, "aria-hidden", "true"));

export function hide(targets, root, selector, useInert, branch) {
  if (isServer) return noop;
  root ??= document.body;
  const { aria, inert, stack } = registry("hide");
  const held = new Map();
  function refresh() {
    const visible = [...targets, ...find(root, selector)];
    const next = new Set();
    const visit = node => {
      const relation = branch(node, visible);
      if (relation === "visible") return;
      if (relation === "hide") {
        if (!held.has(node)) {
          const release = ariaHidden(aria, node);
          if (release) {
            const undo = useInert && node instanceof node.ownerDocument.defaultView.HTMLElement
              ? hold(inert, node, node.inert, () => {
                  node.inert = true;
                  return () => { node.inert = false; };
                })
              : undefined;
            held.set(node, () => { undo?.(); release(); });
          }
        }
        if (held.has(node)) {
          next.add(node);
          if (node.getAttribute("role") !== "row") return;
        }
      }
      for (const child of node.children) visit(child);
    };
    visit(root);
    for (const [node, release] of held) if (!next.has(node)) {
      release();
      held.delete(node);
    }
  }
  const observer = new MutationObserver(refresh);
  const layer = {
    pause: () => observer.disconnect(),
    resume() {
      refresh();
      observer.observe(root, { childList: true, subtree: true });
    },
  };
  stack.at(-1)?.pause();
  stack.push(layer);
  layer.resume();
  return () => {
    const index = stack.indexOf(layer);
    if (index < 0) return;
    layer.pause();
    stack.splice(index, 1);
    for (const release of held.values()) release();
    held.clear();
    if (index === stack.length) stack.at(-1)?.resume();
  };
}

function open(targets, ignore, { root: explicit, ignoreSelector }, rules) {
  const { stack, aria, inert } = registry("inert");
  const held = new Map();
  let root, timer, pendingDoc;
  const layer = { targets, ignore, ignoreSelector, sweep };
  const observer = new MutationObserver(records => {
    for (const record of records) for (const node of record.removedNodes) {
      if (!node.isConnected) release(node);
    }
    sweep();
  });

  function acquire(node) {
    let entry = held.get(node);
    if (!entry) {
      entry = {};
      if (rules.inert) entry.inert = hold(inert, node, node.hasAttribute("inert"), () => set(node, "inert", ""));
    }
    if (rules.aria && !entry.aria) {
      // Chromium keeps the active branch accessible until focus moves away.
      entry.pending = !aria.has(node) && node.getAttribute("aria-hidden") !== "true"
        && rules.focused(node, node.ownerDocument.activeElement);
      if (!entry.pending) entry.aria = ariaHidden(aria, node);
    }
    if (entry.pending || entry.aria || entry.inert) held.set(node, entry);
    else held.delete(node);
  }
  function release(node) {
    const entry = held.get(node);
    if (entry) {
      entry.aria?.();
      entry.inert?.();
      held.delete(node);
    }
  }
  function retry() {
    for (const [node, entry] of held) if (entry.pending) acquire(node);
    syncFocus();
  }
  function afterBlur() {
    clearTimeout(timer);
    timer = setTimeout(retry, 0);
  }
  function syncFocus() {
    const doc = Array.from(held.values()).some(e => e.pending) ? root.ownerDocument : undefined;
    if (doc === pendingDoc) return;
    pendingDoc?.removeEventListener("focusin", retry, true);
    pendingDoc?.removeEventListener("focusout", afterBlur, true);
    clearTimeout(timer);
    pendingDoc = doc;
    doc?.addEventListener("focusin", retry, true);
    doc?.addEventListener("focusout", afterBlur, true);
  }
  function sweep(force = false) {
    const index = stack.indexOf(layer);
    if (index < 0) return;
    const frozen = !force && held.size && layer.targets.every(t => !t.isConnected);
    const exposed = stack.slice(index).flatMap(l => [...l.targets, ...l.ignore, ...find(root, l.ignoreSelector)]);
    if (rules.live && !frozen) {
      const lower = stack.slice(0, index).flatMap(l => l.targets);
      exposed.push(...find(root, rules.live).filter(el => !lower.some(t => el.contains(t))));
    }
    const visible = exposed.filter(el => root.contains(el));
    if (frozen) {
      // A detached modal may be moving between portals. Only release nodes
      // needed by another layer until this one reconnects or closes.
      for (const node of held.keys()) if (rules.exposed(node, visible)) release(node);
    } else {
      const parents = new Set();
      for (let node of visible) {
        while (node !== root && (node = node.parentElement)) parents.add(node);
      }
      const wanted = new Set();
      for (const parent of parents) for (const node of parent.children) {
        if (rules.eligible(node, visible)) wanted.add(node);
      }
      for (const node of held.keys()) if (!wanted.has(node)) release(node);
      for (const node of wanted) if (!held.has(node)) acquire(node);
    }
    retry();
  }
  function update(next, exclusions) {
    layer.targets = next;
    layer.ignore = exclusions;
    const container = explicit ?? next[0].ownerDocument.body;
    if (container !== root) {
      observer.disconnect();
      root = container;
      observer.observe(root, { childList: true, subtree: true });
    }
    for (const other of stack) other.sweep(other === layer);
  }
  function close() {
    const index = stack.indexOf(layer);
    if (index < 0) return;
    stack.splice(index, 1);
    observer.disconnect();
    for (const node of held.keys()) release(node);
    syncFocus();
    for (const other of stack) other.sweep();
  }
  stack.push(layer);
  update(targets, ignore);
  return { update, close };
}

export function inert(input, ignore, options, rules) {
  const targets = many(input);
  return isServer || !targets.length ? noop : open(targets, many(ignore), options, rules).close;
}
export function bindInert(options, rules) {
  let current;
  onCleanup(() => current?.close());
  return {
    update(input, ignore) {
      const targets = many(input);
      if (!targets.length || isServer) {
        current?.close();
        current = undefined;
      } else if (current) current.update(targets, many(ignore));
      else current = open(targets, many(ignore), options, rules);
    },
  };
}
