// The field's DOM bookkeeping (upstream useField.ts, the `ref` prop and the
// `onCleanup`): which elements a field store holds. Platform code, kept in
// JavaScript; elements.d.rx says what it does.
export function registerElement(internalFieldStore, element) {
  // An array reorder transfers registered elements between the field stores, so the element may already be present
  // when the framework re-registers it against the destination store
  if (!internalFieldStore.elements.includes(element)) internalFieldStore.elements.push(element);
}
export function releaseElements(internalFieldStore) {
  // Solid runs cleanups before it removes the elements from the DOM, so this happens in a microtask
  queueMicrotask(() => {
    const elements = internalFieldStore.elements.filter((element) => element.isConnected);
    // Keep `initialElements` in sync while the store still owns it (same reference) and filter it separately
    // otherwise, so the detached element of a removed array item does not survive in the reset baseline
    if (internalFieldStore.elements === internalFieldStore.initialElements) internalFieldStore.initialElements = elements;
    else internalFieldStore.initialElements = internalFieldStore.initialElements.filter((element) => element.isConnected);
    internalFieldStore.elements = elements;
  });
}
export function registerForm(internalFormStore, element) {
  internalFormStore.element = element;
}
/** useField's `props` (upstream useField.ts): one object for the field's life. `name` is a getter over the current
 * field store, as upstream's, so a captured `field.props` names the field the path names now; `autofocus` is read once,
 * when the field is made; the handlers are the field's own, which read the current field when called. */
export function fieldProps(name, autofocus, register, onFocus, onInput, onChange, onBlur) {
  return {
    get name() { return name(); },
    autofocus,
    ref: register,
    onFocus,
    onInput,
    onChange,
    onBlur,
  };
}
