import { createComponent, createContext, getOwner, onCleanup, useContext } from "solid-js";

export function provider(make) {
  const context = createContext();
  return {
    Provider(props) {
      const value = make(props.plugins, props.options)();
      return createComponent(context, { value, get children() { return props.children; } });
    },
    read() {
      const value = useContext(context);
      if (!value) throw new Error("useAnalytics: must be called inside <AnalyticsProvider>");
      return value;
    },
  };
}

export const locationInfo = () => ({
  path: window.location.pathname, url: window.location.href,
  title: document.title, referrer: document.referrer,
});

export const timestamp = () => Date.now();
export function interval(callback, delay) {
  const id = setInterval(callback, delay);
  return () => clearInterval(id);
}
export function inflight() {
  const pending = new Set();
  return {
    add(task) {
      pending.add(task);
      task.finally(() => pending.delete(task));
    },
    // A turn later: what was queued before `initialize` started the plugins is in flight by then.
    async drain() { await null; await Promise.all(pending); },
  };
}
// `add` is declared `handler`: the host calls it after the call that hands it over, from its own turn (06 AC-1h,
// 09 MO-10g), and not once its owner is gone.
export function initialize(items, add) {
  let live = true;
  if (getOwner()) onCleanup(() => { live = false; });
  queueMicrotask(() => { if (live) for (const item of items) add(item); });
}
// What `take` answers, `count` times, the missing ones left out.
export function collect(count, take) {
  const out = [];
  for (let i = 0; i < count; i++) { const item = take(); if (item) out.push(item); }
  return out;
}
export function flag() {
  let raised = false;
  return { raised: () => raised, raise: () => { raised = true; } };
}
