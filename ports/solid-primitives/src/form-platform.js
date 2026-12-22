import {
  createSignal,
  createMemo,
  createRoot,
  getOwner,
  onCleanup,
  runWithOwner,
  untrack,
  createEffect,
} from "solid-js";

export function formData(entries) {
  const fd = new FormData();
  for (const [key, value] of entries) fd.append(key, String(value));
  return fd;
}
export const has = (object, key) => key in object;

// Instantiate one RX scope per configured field under the current owner.
export function fieldsOf(fields, timing, submitted, create) {
  return Object.fromEntries(Object.entries(fields).map(([key, config]) =>
    [key, create(config, timing, submitted)()]));
}

export function validation(validators, initial, value, firstError, status) {
  const sync = [], asyncChecks = [], probes = [];
  for (const check of validators) {
    const probe = check(initial);
    if (probe instanceof Promise) {
      asyncChecks.push(check);
      probes.push(probe);
    } else sync.push(check);
  }
  const error = sync.length ? createMemo(() => firstError(sync, value()), { lazy: true }) : () => null;
  if (!asyncChecks.length) return { error, pending: () => false };

  const [result, publish] = createSignal(null, { ownedWrite: true });
  const input = createMemo(previous => {
    const syncError = error();
    // A synchronous failure invalidates any previous asynchronous result.
    const epoch = previous?.syncError === null && syncError === null ? previous.epoch : {};
    return { value: value(), syncError, epoch };
  });
  const current = createMemo(() => status(input(), result()));
  let first = true;
  createEffect(input, run => {
    const promises = first && run.value === initial ? probes : asyncChecks.map(fn => fn(run.value));
    first = false;
    if (run.syncError !== null) return;
    let stale = false;
    void (async () => {
      for (const promise of promises) {
        const message = await promise;
        if (stale) return;
        if (message !== null) {
          publish({ run, message });
          return;
        }
      }
      publish({ run, message: null });
    })();
    return () => { stale = true; };
  });
  return { error: () => current().error, pending: () => current().pending };
}

export function formRules(values) {
  const [version, bump] = createSignal(0, { ownedWrite: true });
  const rules = [];
  return {
    valid: () => { version(); return rules.every(test => test() === null); },
    add(fn) {
      const error = createMemo(() => fn(values()));
      rules.push(error);
      bump(n => n + 1);
      return error;
    },
  };
}

export function inputs(internalFields) {
  return (name) => {
    const f = internalFields[name];
    if (!f) throw new Error(`createForm: unknown field "${name}"`);
    const active = new Set();
    const syncOne = (a, v) => {
      if (a.checkable) a.input.checked = Boolean(v);
      else if (a.input.value !== String(v ?? "")) a.input.value = String(v ?? "");
    };
    const syncAll = (v) => active.forEach((a) => syncOne(a, v));
    const owned = !!getOwner();
    let disposeRoot;
    if (owned) createEffect(f.value, syncAll);
    const refCallback = (nextEl) => {
      const input = nextEl;
      const checkable = input.type === "checkbox" || input.type === "radio";
      const valueEvent = checkable ? "change" : "input";
      const onValue = () => f.setValue(checkable ? input.checked : input.value);
      const onBlur = () => f.setTouched(true);
      input.addEventListener(valueEvent, onValue);
      input.addEventListener("blur", onBlur);
      const attachment = {
        input,
        checkable,
        teardown: () => {
          if (!active.delete(attachment)) return;
          input.removeEventListener(valueEvent, onValue);
          input.removeEventListener("blur", onBlur);
          if (!owned && active.size === 0) {
            disposeRoot?.();
            disposeRoot = undefined;
          }
        },
      };
      active.add(attachment);
      if (!owned) {
        const mounting = getOwner();
        if (mounting)
          queueMicrotask(() => runWithOwner(mounting, () => onCleanup(attachment.teardown)));
      }
      if (!owned && !disposeRoot)
        disposeRoot = runWithOwner(null, () =>
          createRoot((d) => {
            createEffect(f.value, syncAll);
            return d;
          }),
        );
      syncOne(attachment, untrack(f.value));
      return attachment.teardown;
    };
    if (owned) onCleanup(() => [...active].forEach((a) => a.teardown()));
    return refCallback;
  };
}

export function submitRef(submit) {
  const submitTeardowns = new Set();
  const ref = (el) => {
    const onSubmit = (e) => {
      e.preventDefault();
      void submit();
    };
    el.addEventListener("submit", onSubmit);
    const teardown = () => {
      if (!submitTeardowns.delete(teardown)) return;
      el.removeEventListener("submit", onSubmit);
    };
    submitTeardowns.add(teardown);
    return teardown;
  };
  onCleanup(() => {
    [...submitTeardowns].forEach((t) => t());
  });
  return ref;
}

export function resetListener(element, handler) {
  const form = element.matches("textarea, input, select, button") ? element.form : element.closest("form");
  if (!form) return;
  form.addEventListener("reset", handler, { passive: true });
  return () => form.removeEventListener("reset", handler);
}
