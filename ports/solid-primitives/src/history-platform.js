import { createMemo, createStore, untrack } from "solid-js";
import { isServer } from "@solidjs/web";

// A tracking store is both a derived collection and a writable cursor.
// Memoize each source independently to preserve unchanged callback identity.
export function timeline(inputs, initial, append, jump) {

  const sources = (Array.isArray(inputs) ? inputs : [inputs]).map(input => createMemo(isServer ? () => undefined : input));
  let restoring = false;
  const [state, edit] = createStore(draft => {
    const next = sources.map(read => read() || undefined);
    if (restoring) {
      restoring = false;
      return;
    }
    const updated = append(draft, next);
    if (updated !== draft) {
      draft.index = updated.index;
      draft.entries = updated.entries;
    }
  }, initial);
  if (isServer) return { read: () => initial, go() {} };
  return {
    read: () => state,
    go(delta) {
      let calls;
      edit(draft => {
        const next = jump(draft, delta);
        if (next.index === draft.index) return;
        draft.index = next.index;
        calls = next.calls;
      });
      if (!calls) return;
      restoring = true;
      untrack(() => calls.forEach(restore => restore()));
      queueMicrotask(() => { restoring = false; });
    },
  };
}
export const clientCommand = command => isServer ? () => {} : command;
