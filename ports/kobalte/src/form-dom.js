// Native form events and IDL properties are the imperative boundary. The
// checked state, default value and controlled behavior live in checks.rx.
export function listenReset(root, reset, restore) {
  const form = root.form ?? root.closest("form");
  if (!form) return;
  let pending;
  const listener = () => {
    reset();
    // HTML resets input.checked after dispatching the event. Restore the
    // accepted value even if a controlled or read-only root rejected a change.
    clearTimeout(pending);
    pending = setTimeout(() => { if (root.isConnected) restore(); }, 0);
  };
  form.addEventListener("reset", listener, { passive: true });
  return () => {
    clearTimeout(pending);
    form.removeEventListener("reset", listener);
  };
}

export function syncInput(input, checked, mixed) {
  if (!input) return;
  input.checked = checked;
  input.indeterminate = mixed;
}

const internal = new WeakSet();
export const isInternal = event => internal.has(event);
export const readCheck = event => event.target.checked;
export function signalCheck(input) {
  // Give external native observers the same input and change pair that
  // Kobalte emits on a Checkbox state/value change. Never toggle twice.
  for (const type of ["input", "change"]) {
    const event = new Event(type, { bubbles: true, cancelable: true });
    internal.add(event);
    input.dispatchEvent(event);
  }
}

export const readText = event => event.target.value;
export const readCaret = event => event.target.selectionStart;
export function syncText(input, text, caret) {
  if (!input || input.value === text) return;
  input.value = text;
  if (input.selectionStart == null) return;
  const position = Math.min(caret ?? text.length, text.length);
  input.setSelectionRange(position, position);
}

export function adjustHeight(el) {
  const { alignSelf, overflow } = el.style;
  // Applying overflow:hidden in Firefox loses the scroll position.
  if (!("MozAppearance" in el.style)) el.style.overflow = "hidden";
  el.style.alignSelf = "start";
  el.style.height = "auto";
  el.style.height = el.scrollHeight + el.offsetHeight - el.clientHeight + "px";
  el.style.overflow = overflow;
  el.style.alignSelf = alignSelf;
}
export function submitTextArea(event) {
  const form = event.currentTarget.form;
  if (form) {
    form.requestSubmit();
    event.preventDefault();
  }
}

export function syncRadios(root, name, value) {
  if (!root) return;
  for (const radio of root.querySelectorAll('input[type="radio"]')) {
    if (radio.name === name) radio.checked = radio.value === value;
  }
}
export const isFocused = input => input != null && input.ownerDocument.activeElement === input;
