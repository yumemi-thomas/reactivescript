import { createSignal, untrack } from "solid-js";
import { isServer } from "@solidjs/web";

export const emptySet = () => new Set();
export const read = accessor => accessor?.();

export function control(props, policy, normalize) {
  const initial = () => untrack(() => props.defaultValue?.());
  const [value, apply] = createSignal(() => policy.defined(props.value?.(), initial), { ownedWrite: true });
  let override;
  const get = () => override && props.value?.() === undefined ? override.value : value();
  const set = next => untrack(() => {
    const previous = get();
    const result = typeof next === "function" ? next(previous) : next;
    if (!policy.changed(previous, result)) return;
    if (props.value?.() === undefined) {
      if (isServer) override = { value: result };
      else apply(() => result);
    }
    props.onChange?.(result);
  });
  return [() => normalize(get()), set];
}
export function toggleControl([isSelected, set], enabled) {
  const change = next => { if (enabled()) set(next); };
  return { isSelected, setIsSelected: change, toggle: () => change(value => !value) };
}
