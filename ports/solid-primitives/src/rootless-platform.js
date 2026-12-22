import { createOwner, createRoot, createSignal, getOwner, onCleanup, runWithOwner } from "solid-js";
import { sharedConfig } from "solid-js/internal";
import { isServer } from "@solidjs/web";

export const current = getOwner;
export const server = isServer;
export const hydrating = () => !!sharedConfig.hydrating;

function root(parent, factory) {
  return runWithOwner(parent, () => createRoot(factory));
}
export const disposable = (factory, owners) => branch(factory, owners, true);
export function branch(factory, owners, disposable) {
  return root(owners[0], dispose => {
    for (const owner of owners) if (owner) runWithOwner(owner, () => onCleanup(dispose));
    const result = factory(dispose);
    return disposable ? dispose : result;
  });
}
export const callbackAt = (fn, owner) => owner ? (...args) => runWithOwner(owner, () => fn(...args)) : fn;

// Roots made later, from code running below `parent`, would take their hydration ids from its counter at that moment
// and shift its later children (Solid's RUN_WITH_ANCESTOR_OWNER). They are made under a scope owner made up front
// instead, on the server and in the browser alike.
const scopeOf = parent => !parent ? parent : parent === getOwner() ? createOwner() : runWithOwner(parent, () => createOwner());
export function singleton(factory, parent, fresh) {
  parent = scopeOf(parent);
  let state;
  return (...args) => {
    if (fresh()) return root(parent, factory);
    const active = state ??= root(parent, dispose => ({
      dispose, refs: 0, value: factory(dispose, ...args),
    }));
    active.refs++;
    onCleanup(() => {
      if (--active.refs) return;
      queueMicrotask(() => {
        if (active === state && !active.refs) {
          state = undefined;
          active.dispose();
        }
      });
    });
    return active.value;
  };
}

export function pool(factory, limit, { without, trim, keep }) {
  const parent = scopeOf(getOwner());
  const always = () => true;
  if (isServer) return arg => root(parent, dispose => factory(() => arg, always, dispose));
  let idle = [], scheduled = false;
  const options = { ownedWrite: true };
  function create(arg) {
    return root(parent, dispose => {
      const [input, update] = createSignal(arg, options);
      const [active, setActive] = factory.length > 1 ? createSignal(true, options) : [always, () => {}];
      const slot = { update, setActive, closed: false, close() {
        if (slot.closed) return;
        slot.closed = true;
        setActive(false);
        idle = without(idle, slot);
        dispose();
      } };
      slot.value = factory(input, active, slot.close);
      return slot;
    });
  }
  function reclaim(slot) {
    if (slot.closed) return;
    slot.setActive(false);
    idle.push(slot);
    if (scheduled || idle.length <= limit) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      const excess = trim(idle, limit);
      idle = keep(idle, limit);
      for (const item of excess) item.close();
    });
  }
  onCleanup(() => {
    const remaining = idle;
    idle = [];
    for (const item of remaining) item.close();
  });
  return arg => {
    let slot = idle.pop();
    if (slot) {
      slot.update(() => arg);
      slot.setActive(true);
    } else slot = create(arg);
    onCleanup(() => reclaim(slot));
    return slot.value;
  };
}
