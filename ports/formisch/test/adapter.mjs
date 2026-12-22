// Test-only adapter: the upstream suites import the adapter's source files (`./createForm.ts`, `../../primitives`,
// …); in the rx run each of those files re-exports this module. It unwraps the built package's module factory ABI
// and nothing else: no original implementation is imported. RX factories answer an accessor of their result;
// exported values are accessors of the value.
import make from "@rx-ports/formisch";
import { createApp } from "@reactivescript/runtime";

const rt = createApp({ root: null });
const api = make(rt);
const hook = name => (...args) => api[name](...args)();

export const createForm = hook("createForm");
export const useField = hook("useField");
export const useFieldArray = hook("useFieldArray");
export const Form = api.Form;
export const Field = api.Field;
export const FieldArray = api.FieldArray;
for (const name of ["getDeepError", "getDeepErrorEntries", "getDeepErrorEntry", "getDeepErrors", "getDirtyInput", "getDirtyPaths",
  "getErrors", "getInput", "isDirty", "isEdited", "isTouched", "isValid", "pickDirty", "handleSubmit", "focus", "insert", "move",
  "remove", "replace", "reset", "setErrors", "setInput", "submit", "swap", "validate"]) if (typeof api[name] !== "function") throw new Error(name);
export const getDeepError = api.getDeepError(), getDeepErrorEntries = api.getDeepErrorEntries(), getDeepErrorEntry = api.getDeepErrorEntry(),
  getDeepErrors = api.getDeepErrors(), getDirtyInput = api.getDirtyInput(), getDirtyPaths = api.getDirtyPaths(), getErrors = api.getErrors(),
  getInput = api.getInput(), isDirty = api.isDirty(), isEdited = api.isEdited(), isTouched = api.isTouched(), isValid = api.isValid(),
  pickDirty = api.pickDirty(), handleSubmit = api.handleSubmit(), focus = api.focus(), insert = api.insert(), move = api.move(),
  remove = api.remove(), replace = api.replace(), reset = api.reset(), setErrors = api.setErrors(), setInput = api.setInput(),
  submit = api.submit(), swap = api.swap(), validate = api.validate();
// Upstream's internal `unwrap` (utils/unwrap, a MaybeGetter read) has no counterpart in the package: RX reads a `ref`
// argument through its runtime (`refArg`, E-9b). unwrap.test.ts checks that convention here.
export const unwrap = value => rt.refArg(value)();
