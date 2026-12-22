import a11y from "@rx-ports/solid-primitives/a11y";
import { createApp } from "@reactivescript/runtime";
import { createContext } from "solid-js";

// One module identity links JSX's Solid provider to the native named context.
// ReactiveScript stores a context provision as either {value} or {get}.
const rt = createApp({ root: null });
const api = a11y(rt);
const Provider = createContext(undefined);
export function FormControlContext(props) {
  return Provider({
    value: props.value,
    get children() {
      rt.provide(api.FormControlContext, { value: props.value });
      return props.children;
    },
  });
}
const read = name => (...args) => api[name](...args)();
export const useFormControl = read("useFormControl");
export const createFormControl = read("createFormControl");
export const createFormControlInput = read("createFormControlInput");
export const makeAnnounce = read("makeAnnounce");
export const createAnnounce = read("createAnnounce");
export const createReducedMotion = api.createReducedMotion;
