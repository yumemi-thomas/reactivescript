import { createSignal, isPending, onFlush, untrack } from "solid-js";

export const infinite = Infinity;
export const milliseconds = delay => typeof delay === "function" ? delay() : delay ?? 0;

// Preserve the item's identity even when the item is itself a function.
// Switch only after the previous subtree has unmounted for a complete flush.
export function stage(item, initialEnter, present, reconcile) {
  const current = untrack(item);
  const initial = present(current);
  const options = { ownedWrite: true };
  const [value, setValue] = createSignal({ item: current }, options);
  const [requested, setRequested] = createSignal(initial, options);
  const [visible, setVisible] = createSignal(initial && !initialEnter ? 0 : -1, options);
  const [entered, setEntered] = createSignal(initial && !initialEnter ? 0 : -1, options);
  const [exited, setExited] = createSignal(0, options);
  let ref;
  let lastExit = 0;
  function sync(next, mounted) {
    const update = reconcile(untrack(value).item, next, mounted);
    if (update === "swap") setValue({ item: next });
    if (update !== "hold") setRequested(update !== "exit");
  }
  function finish(id, mounted) {
    if (id === lastExit) return;
    lastExit = id;
    setExited(id);
    onFlush(() => {
      if (isPending(item)) return;
      let next;
      try { next = untrack(item); } catch { return; }
      sync(next, untrack(mounted));
    });
  }
  return {
    get requested() { return requested(); },
    get visible() { return visible(); },
    get entered() { return entered(); },
    get exited() { return exited(); },
    get element() { return ref; },
    get item() { return value().item; },
    ref(el) { ref = el; },
    sync, finish,
    show: id => { setVisible(id); },
    enter: id => { setEntered(id); },
  };
}

// Bind the completion callback to the specific transition that produced it.
export function completion(generation, resolve) {
  function done(event) {
    untrack(() => resolve(event));
  }
  function bindDone() {
    const id = untrack(generation);
    return event => { if (untrack(generation) === id) done(event); };
  }
  return { done, bindDone };
}

export function frame(ready) {
  void document.body.offsetHeight;
  const id = requestAnimationFrame(ready);
  return () => cancelAnimationFrame(id);
}

// Web Animations may finish, reject on cancellation, or be replaced while
// waiting. Bound the total waiting time and release the deadline on cleanup.
export function settle(element, duration, limit, blocking, finish) {
  if (!element?.isConnected || typeof element.getAnimations !== "function") {
    const id = setTimeout(finish, duration);
    return () => clearTimeout(id);
  }
  let cancelled = false;
  let stop;
  const deadline = new Promise(resolve => { stop = resolve; });
  const timer = setTimeout(stop, limit);
  async function wait() {
    for (let round = 0; round < 10 && !cancelled; round++) {
      const current = element.getAnimations({ subtree: true }).filter(blocking);
      if (!current.length) break;
      const next = await Promise.race([Promise.allSettled(current.map(a => a.finished)), deadline]);
      if (next === undefined) break;
    }
  }
  void wait().then(() => {
    clearTimeout(timer);
    if (!cancelled) finish();
  });
  return () => {
    cancelled = true;
    clearTimeout(timer);
    stop();
  };
}
