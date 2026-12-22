import { createMemo, onCleanup } from "solid-js";

export const array = Array.isArray;

export function ending(raw) {
  const text = raw.trimEnd();
  const partial = /[,:]\s*([a-z]+)$/.exec(text)?.[1];
  if (partial) {
    const word = ["true", "false", "null"].find(token => token.startsWith(partial));
    if (word) return text + word.slice(partial.length);
  }
  return text.replace(/[,:]$/, "");
}

export function stream(fetcher, complete) {
  return async function* (...args) {
    const response = await fetcher(...args);
    const body = response instanceof Response ? response.body : response;
    if (!body) return;
    const reader = body.getReader();
    const decoder = new TextDecoder();
    let text = "";
    try {
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        if (value) text += typeof value === "string" ? value : decoder.decode(value, { stream: true });
        if (!complete) yield text;
        else {
          const partial = complete(text);
          let result;
          try { result = JSON.parse(partial); }
          catch { continue; } // The token may be incomplete until the next chunk.
          yield result;
        }
      }
    } finally { reader.releaseLock?.(); }
  };
}

const children = new WeakMap();
export function control(options = {}, owned, replace, ignored) {
  // Explicit abort targets only the current request. The Solid owner also
  // owns earlier overlapping requests when autoAbort is turned off.
  const live = owned ? new Set() : undefined;
  let current, disposed = false;
  function abort(reason) { current?.abort(reason); }
  const parent = options.chainTo;
  const chained = () => abort("chain abort");
  if (owned) onCleanup(() => {
    disposed = true;
    for (const controller of live) controller.abort();
  });
  function signal() {
    if (current && replace(options.autoAbort, current.signal.aborted)) abort("retry");
    const controller = new AbortController();
    if (disposed) {
      controller.abort();
      return controller.signal;
    }
    current = controller;
    live?.add(controller);
    if (parent) {
      if (!children.has(parent)) children.set(parent, new Set());
      children.get(parent).add(chained);
    }
    const timer = options.timeout ? setTimeout(() => controller.abort("timeout"), options.timeout) : undefined;
    controller.signal.addEventListener("abort", () => {
      clearTimeout(timer);
      live?.delete(controller);
      if (controller === current) {
        current = undefined;
        if (parent) children.get(parent).delete(chained);
      }
      // Aborting a child can register a new request. Only propagate to the
      // subscriptions that existed at the time of this abort.
      for (const cancel of [...(children.get(signal) ?? [])]) cancel();
    }, { once: true });
    return controller.signal;
  }
  return [signal, abort, error => { if (!ignored(error?.name ?? "")) throw error; }];
}

export function retrying(fetcher, delay, retries, again) {
  return async function* (previous) {
    let attempt = 0;
    for (;;) {
      try {
        const result = fetcher(previous);
        if (typeof result?.then === "function") yield await result;
        else if (result?.[Symbol.iterator] || result?.[Symbol.asyncIterator]) {
          for await (const item of result) yield item;
        } else yield result;
        return;
      } catch {
        if (!again(attempt++, retries)) {
          throw new Error("retry failed " + retries + " times");
        }
        if (delay) await new Promise(resolve => setTimeout(resolve, delay));
      }
    }
  };
}

export const aggregate = (read, initial, options, collect) =>
  createMemo((prev = initial) => collect(prev, read()), options);
