// DOM and Solid platform operations for a11y.rx.
import { createSignal, createUniqueId, onCleanup, runWithOwner } from "solid-js";
import { isServer } from "@solidjs/web";

export const access = x => typeof x === "function" ? x() : x;
export function unique(prefix) {
  let value;
  return () => value ??= prefix + createUniqueId();
}

// A label, field or description may register during render and unregister in
// its owner's cleanup. Each slot permits just that local write.
export function registration() {
  const [id, setId] = createSignal(undefined, { ownedWrite: true });
  return {
    id,
    register(value) {
      setId(value);
      return () => setId(undefined);
    },
  };
}

export function required(value) {
  if (!value) throw new Error("useFormControl must be used within a FormControlContext");
  return value;
}

function region(politeness, style, delay) {
  const element = document.createElement("div");
  element.setAttribute("aria-live", politeness);
  element.setAttribute("aria-atomic", "true");
  element.style.cssText = style;
  document.body.appendChild(element);
  let timeout;
  return {
    announce(message) {
      element.textContent = "";
      clearTimeout(timeout);
      timeout = setTimeout(() => { element.textContent = message; }, delay);
    },
    dispose() {
      clearTimeout(timeout);
      element.remove();
    },
  };
}

export function regions(style, delay, managed) {
  if (isServer) return [() => {}, () => {}];
  const polite = region("polite", style, delay);
  const assertive = region("assertive", style, delay);
  const announce = (message, mode) => (mode === "assertive" ? assertive : polite).announce(message);
  const dispose = () => { polite.dispose(); assertive.dispose(); };
  if (managed) onCleanup(dispose);
  return [announce, dispose];
}

export const matchMedia = query => isServer ? undefined : window.matchMedia(query);
export function subscribe(query, handler) {
  if (!query) return;
  const listener = event => runWithOwner(null, () => handler(event.matches));
  query.addEventListener("change", listener);
  onCleanup(() => query.removeEventListener("change", listener));
}
