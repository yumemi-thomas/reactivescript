import makeModule from "@rx-ports/solid-primitives/form";
import { createApp } from "@reactivescript/runtime";
import { createContext } from "solid-js";
const rt = createApp({ root: null });
const api = makeModule(rt);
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
export const useFormControl = () => api.useFormControl()();
export const createFormControl = (...args) => api.createFormControl(...args)();
export const createFormControlInput = (...args) => api.createFormControlInput(...args)();
export const createForm = (...args) => api.createForm(...args)();
export const createFormResetListener = (...args) => api.createFormResetListener(...args)();
export const toFormData = api.toFormData;
