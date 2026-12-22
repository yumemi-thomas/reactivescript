import { createEffect, createMemo, createRoot, getOwner, onCleanup } from "solid-js";

function timer(ms, fail, reason, schedule) {
  return new Promise((resolve, reject) => {
    const id = setTimeout(fail ? () => reject(reason) : resolve, ms);
    schedule?.(id);
  });
}
export const timeout = (ms, fail = false, reason = "Timeout") => timer(ms, fail, reason);

export function race(input, ms, fail = false, reason = "Timeout") {
  let id;
  const values = Array.isArray(input) ? input : [input];
  const alarm = timer(ms, fail, reason, handle => { id = handle; });
  return Promise.race([...values, alarm]).finally(() => {
    clearTimeout(id);
    for (const value of values) if (typeof value?.dispose === "function") value.dispose();
  });
}

export function waitFor(mode, select) {
  return input => {
    const conditions = mode === "one" ? [input] : input;
    if (!conditions.length) {
      if (mode === "all") return Object.assign(Promise.resolve([]), { dispose() {} });
      let dispose;
      const pending = new Promise((_, reject) => { dispose = () => reject(); });
      return Object.assign(pending, { dispose });
    }
    const wait = createRoot(dispose => {
      const reads = conditions.map(fn => createMemo(fn));
      const ready = new Promise((resolve, reject) => {
        onCleanup(reject);
        createEffect(() => reads.map(read => read()), values => {
          const result = select(values);
          if (result === undefined) return;
          resolve(result);
          dispose();
        });
      });
      return Object.assign(ready, { dispose });
    });
    if (getOwner()) onCleanup(wait.dispose);
    return wait;
  };
}

export function retryWith(attempts, again) {
  return async (work, { times = 3, delay = 0, shouldRetry } = {}) => {
    const count = attempts(times);
    if (!count) throw new TypeError("retry: options.times must be a finite number >= 1, got " + times);
    for (let i = 0; ; i++) {
      try { return await work(); }
      catch (error) {
        if ((shouldRetry && !shouldRetry(error)) || !again(i, count)) throw error;
        const ms = typeof delay === "function" ? delay(i) : delay;
        if (ms > 0) await timeout(ms);
      }
    }
  };
}

export function countdown(read, remaining, reached) {
  return () => { read(); return reached(--remaining); };
}
