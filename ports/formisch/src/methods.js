// packages/methods of Formisch at b294051f719ed8e31b42e267f53e2c40583e1dd3 (open-circle/formisch), Solid 2 build, bundled from source by build.mjs. Do not edit.

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/methods/src/focus/focus.ts
import {
  focusFieldElement,
  getFieldStore,
  INTERNAL
} from "./internals.js";
function focus(form, config) {
  const internalFieldStore = getFieldStore(form[INTERNAL], config.path);
  if (internalFieldStore) {
    focusFieldElement(internalFieldStore);
  }
}

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/methods/src/getDeepError/getDeepError.ts
import {
  getFieldStore as getFieldStore2,
  INTERNAL as INTERNAL2,
  walkFieldStore
} from "./internals.js";
// @__NO_SIDE_EFFECTS__
function getDeepError(form, config) {
  const internalFieldStore = config?.path ? getFieldStore2(form[INTERNAL2], config.path) : form[INTERNAL2];
  if (!internalFieldStore) {
    return null;
  }
  let deepError = null;
  walkFieldStore(internalFieldStore, (internalFieldStore2) => {
    const errors = internalFieldStore2.errors.value;
    if (errors) {
      deepError = errors[0];
      return true;
    }
  });
  return deepError;
}

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/methods/src/getDeepErrorEntries/getDeepErrorEntries.ts
import {
  getFieldStore as getFieldStore3,
  INTERNAL as INTERNAL3,
  walkFieldStore as walkFieldStore2
} from "./internals.js";
// @__NO_SIDE_EFFECTS__
function getDeepErrorEntries(form, config) {
  const internalFieldStore = config?.path ? getFieldStore3(form[INTERNAL3], config.path) : form[INTERNAL3];
  if (!internalFieldStore) {
    return [];
  }
  const entries = [];
  walkFieldStore2(internalFieldStore, (internalFieldStore2) => {
    const errors = internalFieldStore2.errors.value;
    if (errors) {
      entries.push({
        path: internalFieldStore2.path,
        errors
      });
    }
  });
  return entries;
}

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/methods/src/getDeepErrorEntry/getDeepErrorEntry.ts
import {
  getFieldStore as getFieldStore4,
  INTERNAL as INTERNAL4,
  walkFieldStore as walkFieldStore3
} from "./internals.js";
// @__NO_SIDE_EFFECTS__
function getDeepErrorEntry(form, config) {
  const internalFieldStore = config?.path ? getFieldStore4(form[INTERNAL4], config.path) : form[INTERNAL4];
  if (!internalFieldStore) {
    return null;
  }
  let entry = null;
  walkFieldStore3(internalFieldStore, (internalFieldStore2) => {
    const errors = internalFieldStore2.errors.value;
    if (errors) {
      entry = {
        path: internalFieldStore2.path,
        errors
      };
      return true;
    }
  });
  return entry;
}

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/methods/src/getDeepErrors/getDeepErrors.ts
import {
  getFieldStore as getFieldStore5,
  INTERNAL as INTERNAL5,
  walkFieldStore as walkFieldStore4
} from "./internals.js";
// @__NO_SIDE_EFFECTS__
function getDeepErrors(form, config) {
  const internalFieldStore = config?.path ? getFieldStore5(form[INTERNAL5], config.path) : form[INTERNAL5];
  if (!internalFieldStore) {
    return null;
  }
  let deepErrors = null;
  walkFieldStore4(internalFieldStore, (internalFieldStore2) => {
    const errors = internalFieldStore2.errors.value;
    if (errors) {
      if (deepErrors) {
        deepErrors.push(...errors);
      } else {
        deepErrors = [...errors];
      }
    }
  });
  return deepErrors;
}

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/methods/src/getDirtyInput/getDirtyInput.ts
import {
  getDirtyFieldInput,
  getFieldStore as getFieldStore6,
  INTERNAL as INTERNAL6
} from "./internals.js";
// @__NO_SIDE_EFFECTS__
function getDirtyInput(form, config) {
  const internalFieldStore = config?.path ? getFieldStore6(form[INTERNAL6], config.path) : form[INTERNAL6];
  return internalFieldStore ? getDirtyFieldInput(internalFieldStore) : void 0;
}

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/methods/src/getDirtyPaths/getDirtyPaths.ts
import {
  getFieldBool,
  getFieldStore as getFieldStore7,
  INTERNAL as INTERNAL7
} from "./internals.js";
// @__NO_SIDE_EFFECTS__
function getDirtyPaths(form, config) {
  const paths = [];
  const internalFieldStore = config?.path ? getFieldStore7(form[INTERNAL7], config.path) : form[INTERNAL7];
  if (internalFieldStore) {
    /* @__PURE__ */ collectDirtyPaths(internalFieldStore, paths);
  }
  return paths;
}
// @__NO_SIDE_EFFECTS__
function collectDirtyPaths(internalFieldStore, paths) {
  if (internalFieldStore.kind === "object" && internalFieldStore.input.value) {
    const lengthBefore = paths.length;
    for (const key in internalFieldStore.children) {
      /* @__PURE__ */ collectDirtyPaths(internalFieldStore.children[key], paths);
    }
    if (paths.length === lengthBefore && internalFieldStore.isDirty.value && internalFieldStore.path.length > 0) {
      paths.push([...internalFieldStore.path]);
    }
  } else if (internalFieldStore.kind === "value") {
    if (internalFieldStore.isDirty.value && internalFieldStore.path.length > 0) {
      paths.push([...internalFieldStore.path]);
    }
  } else if (getFieldBool(internalFieldStore, "isDirty") && internalFieldStore.path.length > 0) {
    paths.push([...internalFieldStore.path]);
  }
}

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/methods/src/getErrors/getErrors.ts
import {
  getFieldStore as getFieldStore8,
  INTERNAL as INTERNAL8
} from "./internals.js";
// @__NO_SIDE_EFFECTS__
function getErrors(form, config) {
  const internalFieldStore = config?.path ? getFieldStore8(form[INTERNAL8], config.path) : form[INTERNAL8];
  return internalFieldStore?.errors.value ?? null;
}

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/methods/src/getInput/getInput.ts
import {
  getFieldInput,
  getFieldStore as getFieldStore9,
  INTERNAL as INTERNAL9
} from "./internals.js";
// @__NO_SIDE_EFFECTS__
function getInput(form, config) {
  const internalFieldStore = config?.path ? getFieldStore9(form[INTERNAL9], config.path) : form[INTERNAL9];
  return internalFieldStore ? getFieldInput(internalFieldStore) : void 0;
}

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/methods/src/handleSubmit/handleSubmit.ts
import {
  INTERNAL as INTERNAL10,
  validateFormInput
} from "./internals.js";
// @__NO_SIDE_EFFECTS__
function handleSubmit(form, handler) {
  return async (event) => {
    event?.preventDefault();
    const internalFormStore = form[INTERNAL10];
    const submissionId = ++internalFormStore.submissionId;
    let isHandlingSubmit = false;
    internalFormStore.isSubmitted.value = true;
    internalFormStore.isSubmitting.value = true;
    const validationId = internalFormStore.validationId + 1;
    try {
      const result = await validateFormInput(internalFormStore, {
        shouldFocus: true
      });
      if (result.success && internalFormStore.submissionId === submissionId && internalFormStore.validationId === validationId) {
        isHandlingSubmit = true;
        await handler(result.output, event);
      }
    } catch (error) {
      if (internalFormStore.submissionId === submissionId && (isHandlingSubmit || internalFormStore.validationId === validationId)) {
        internalFormStore.errors.value = [
          error && typeof error === "object" && "message" in error && typeof error.message === "string" ? error.message : "An unknown error has occurred."
        ];
      }
    } finally {
      if (internalFormStore.submissionId === submissionId) {
        internalFormStore.isSubmitting.value = false;
      }
    }
  };
}

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/methods/src/insert/insert.ts
import {
  batch,
  copyItemState,
  createId,
  getFieldStore as getFieldStore10,
  initializeFieldStore,
  INTERNAL as INTERNAL11,
  resetItemState,
  untrack,
  validateIfRequired
} from "./internals.js";
function insert(form, config) {
  const internalFormStore = form[INTERNAL11];
  const internalArrayStore = getFieldStore10(internalFormStore, config.path);
  if (internalArrayStore) {
    let internalFieldStore = internalFormStore;
    for (let index = 0; index < config.path.length - 1; index++) {
      internalFieldStore = internalFieldStore.children[config.path[index]];
      internalFieldStore.input.value = true;
    }
    const items = untrack(() => internalArrayStore.items.value);
    const insertIndex = config.at === void 0 ? items.length : config.at;
    if (insertIndex >= 0 && insertIndex <= items.length) {
      batch(() => {
        internalFormStore.validationId++;
        internalFormStore.isValidating.value = false;
        for (let index = items.length; index > insertIndex; index--) {
          if (!internalArrayStore.children[index]) {
            internalArrayStore.children[index] = {};
            initializeFieldStore(
              internalFormStore,
              internalArrayStore.children[index],
              // @ts-expect-error
              internalArrayStore.schema.item,
              void 0,
              [...internalArrayStore.path, index]
            );
          }
          copyItemState(
            internalFormStore,
            internalArrayStore.children[index - 1],
            internalArrayStore.children[index]
          );
        }
        if (!internalArrayStore.children[insertIndex]) {
          internalArrayStore.children[insertIndex] = {};
          initializeFieldStore(
            internalFormStore,
            internalArrayStore.children[insertIndex],
            // @ts-expect-error
            internalArrayStore.schema.item,
            config.initialInput,
            [...internalArrayStore.path, insertIndex]
          );
        } else {
          resetItemState(
            internalFormStore,
            internalArrayStore.children[insertIndex],
            config.initialInput
          );
        }
        const newItems = [...items];
        newItems.splice(insertIndex, 0, createId());
        internalArrayStore.items.value = newItems;
        internalArrayStore.input.value = true;
        internalArrayStore.isTouched.value = true;
        internalArrayStore.isEdited.value = true;
        internalArrayStore.isDirty.value = true;
        validateIfRequired(internalFormStore, internalArrayStore, "input");
      });
    }
  }
}

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/methods/src/isDirty/isDirty.ts
import {
  getFieldBool as getFieldBool2,
  getFieldStore as getFieldStore11,
  INTERNAL as INTERNAL12
} from "./internals.js";
// @__NO_SIDE_EFFECTS__
function isDirty(form, config) {
  const internalFieldStore = config?.path ? getFieldStore11(form[INTERNAL12], config.path) : form[INTERNAL12];
  return internalFieldStore ? getFieldBool2(internalFieldStore, "isDirty") : false;
}

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/methods/src/isEdited/isEdited.ts
import {
  getFieldBool as getFieldBool3,
  getFieldStore as getFieldStore12,
  INTERNAL as INTERNAL13
} from "./internals.js";
// @__NO_SIDE_EFFECTS__
function isEdited(form, config) {
  const internalFieldStore = config?.path ? getFieldStore12(form[INTERNAL13], config.path) : form[INTERNAL13];
  return internalFieldStore ? getFieldBool3(internalFieldStore, "isEdited") : false;
}

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/methods/src/isTouched/isTouched.ts
import {
  getFieldBool as getFieldBool4,
  getFieldStore as getFieldStore13,
  INTERNAL as INTERNAL14
} from "./internals.js";
// @__NO_SIDE_EFFECTS__
function isTouched(form, config) {
  const internalFieldStore = config?.path ? getFieldStore13(form[INTERNAL14], config.path) : form[INTERNAL14];
  return internalFieldStore ? getFieldBool4(internalFieldStore, "isTouched") : false;
}

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/methods/src/isValid/isValid.ts
import {
  getFieldBool as getFieldBool5,
  getFieldStore as getFieldStore14,
  INTERNAL as INTERNAL15
} from "./internals.js";
// @__NO_SIDE_EFFECTS__
function isValid(form, config) {
  const internalFieldStore = config?.path ? getFieldStore14(form[INTERNAL15], config.path) : form[INTERNAL15];
  return !internalFieldStore || !getFieldBool5(internalFieldStore, "errors");
}

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/methods/src/move/move.ts
import {
  batch as batch2,
  copyItemState as copyItemState2,
  getFieldStore as getFieldStore15,
  initializeFieldStore as initializeFieldStore2,
  INTERNAL as INTERNAL16,
  untrack as untrack2,
  validateIfRequired as validateIfRequired2
} from "./internals.js";
function move(form, config) {
  const internalFormStore = form[INTERNAL16];
  const internalArrayStore = getFieldStore15(internalFormStore, config.path);
  if (internalArrayStore) {
    const items = untrack2(() => internalArrayStore.items.value);
    if (config.from >= 0 && config.from <= items.length - 1 && config.to >= 0 && config.to <= items.length - 1 && config.from !== config.to) {
      batch2(() => {
        internalFormStore.validationId++;
        internalFormStore.isValidating.value = false;
        const newItems = [...items];
        newItems.splice(config.to, 0, newItems.splice(config.from, 1)[0]);
        internalArrayStore.items.value = newItems;
        const tempInternalFieldStore = {};
        initializeFieldStore2(
          internalFormStore,
          tempInternalFieldStore,
          // @ts-expect-error
          internalArrayStore.schema.item,
          void 0,
          []
        );
        copyItemState2(
          internalFormStore,
          internalArrayStore.children[config.from],
          tempInternalFieldStore
        );
        if (config.from < config.to) {
          for (let index = config.from; index < config.to; index++) {
            copyItemState2(
              internalFormStore,
              internalArrayStore.children[index + 1],
              internalArrayStore.children[index]
            );
          }
        } else {
          for (let index = config.from; index > config.to; index--) {
            copyItemState2(
              internalFormStore,
              internalArrayStore.children[index - 1],
              internalArrayStore.children[index]
            );
          }
        }
        copyItemState2(
          internalFormStore,
          tempInternalFieldStore,
          internalArrayStore.children[config.to]
        );
        internalArrayStore.isTouched.value = true;
        internalArrayStore.isEdited.value = true;
        internalArrayStore.isDirty.value = internalArrayStore.startItems.value.join() !== newItems.join();
        validateIfRequired2(internalFormStore, internalArrayStore, "input");
      });
    }
  }
}

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/methods/src/pickDirty/pickDirty.ts
import {
  getFieldBool as getFieldBool6,
  INTERNAL as INTERNAL17
} from "./internals.js";
// @__NO_SIDE_EFFECTS__
function pickDirty(form, config) {
  if (!getFieldBool6(form[INTERNAL17], "isDirty")) {
    return void 0;
  }
  const result = /* @__PURE__ */ pickFieldValue(form[INTERNAL17], config.from);
  return Object.keys(result).length ? result : void 0;
}
// @__NO_SIDE_EFFECTS__
function pickFieldValue(internalFieldStore, value) {
  if (internalFieldStore.kind === "object" && internalFieldStore.input.value && value && typeof value === "object" && !Array.isArray(value)) {
    const result = {};
    for (const key in internalFieldStore.children) {
      const child = internalFieldStore.children[key];
      if (getFieldBool6(child, "isDirty") && key in value) {
        result[key] = /* @__PURE__ */ pickFieldValue(
          child,
          value[key]
        );
      }
    }
    return result;
  }
  return value;
}

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/methods/src/remove/remove.ts
import {
  batch as batch3,
  copyItemState as copyItemState3,
  getFieldStore as getFieldStore16,
  INTERNAL as INTERNAL18,
  untrack as untrack3,
  validateIfRequired as validateIfRequired3
} from "./internals.js";
function remove(form, config) {
  const internalFormStore = form[INTERNAL18];
  const internalArrayStore = getFieldStore16(internalFormStore, config.path);
  if (internalArrayStore) {
    const items = untrack3(() => internalArrayStore.items.value);
    if (config.at >= 0 && config.at <= items.length - 1) {
      batch3(() => {
        internalFormStore.validationId++;
        internalFormStore.isValidating.value = false;
        const newItems = [...items];
        newItems.splice(config.at, 1);
        internalArrayStore.items.value = newItems;
        for (let index = config.at; index < items.length - 1; index++) {
          copyItemState3(
            internalFormStore,
            internalArrayStore.children[index + 1],
            internalArrayStore.children[index]
          );
        }
        internalArrayStore.isTouched.value = true;
        internalArrayStore.isEdited.value = true;
        internalArrayStore.isDirty.value = internalArrayStore.startItems.value.join() !== newItems.join();
        validateIfRequired3(internalFormStore, internalArrayStore, "input");
      });
    }
  }
}

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/methods/src/replace/replace.ts
import {
  batch as batch4,
  createId as createId2,
  getFieldStore as getFieldStore17,
  INTERNAL as INTERNAL19,
  resetItemState as resetItemState2,
  untrack as untrack4,
  validateIfRequired as validateIfRequired4
} from "./internals.js";
function replace(form, config) {
  const internalFormStore = form[INTERNAL19];
  const internalArrayStore = getFieldStore17(internalFormStore, config.path);
  if (internalArrayStore) {
    const items = untrack4(() => internalArrayStore.items.value);
    if (config.at >= 0 && config.at <= items.length - 1) {
      batch4(() => {
        internalFormStore.validationId++;
        internalFormStore.isValidating.value = false;
        const newItems = [...items];
        newItems[config.at] = createId2();
        internalArrayStore.items.value = newItems;
        resetItemState2(
          internalFormStore,
          internalArrayStore.children[config.at],
          config.initialInput
        );
        internalArrayStore.isTouched.value = true;
        internalArrayStore.isEdited.value = true;
        internalArrayStore.isDirty.value = true;
        validateIfRequired4(internalFormStore, internalArrayStore, "input");
      });
    }
  }
}

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/methods/src/reset/reset.ts
import {
  batch as batch5,
  getFieldStore as getFieldStore18,
  INTERNAL as INTERNAL20,
  setInitialFieldInput,
  untrack as untrack5,
  validateFormInput as validateFormInput2,
  walkFieldStore as walkFieldStore5
} from "./internals.js";
function reset(form, config) {
  batch5(() => {
    untrack5(() => {
      const internalFormStore = form[INTERNAL20];
      const internalFieldStore = config?.path ? getFieldStore18(internalFormStore, config.path) : internalFormStore;
      if (internalFieldStore) {
        internalFormStore.validationId++;
        internalFormStore.isValidating.value = false;
        if (config && "initialInput" in config) {
          setInitialFieldInput(
            internalFormStore,
            internalFieldStore,
            config.initialInput
          );
        }
        walkFieldStore5(internalFieldStore, (internalFieldStore2) => {
          internalFieldStore2.elements = internalFieldStore2.initialElements;
          if (!config?.keepErrors) {
            internalFieldStore2.errors.value = null;
          }
          if (!config?.keepTouched) {
            internalFieldStore2.isTouched.value = false;
          }
          if (!config?.keepEdited) {
            internalFieldStore2.isEdited.value = false;
          }
          internalFieldStore2.startInput.value = internalFieldStore2.initialInput.value;
          if (!config?.keepInput) {
            internalFieldStore2.input.value = internalFieldStore2.initialInput.value;
          }
          if (internalFieldStore2.kind === "array") {
            internalFieldStore2.startItems.value = internalFieldStore2.initialItems.value;
            if (!config?.keepInput || // Hint: The array items are just an internal concept used to
            // store and track changes. We reset anyway if the lengths are
            // equal because otherwise, the field may be in a dirty state
            // even though there is no visible change for the end user.
            internalFieldStore2.startItems.value.length === internalFieldStore2.items.value.length) {
              internalFieldStore2.items.value = internalFieldStore2.initialItems.value;
            }
            internalFieldStore2.isDirty.value = internalFieldStore2.startInput.value !== internalFieldStore2.input.value || internalFieldStore2.startItems.value !== internalFieldStore2.items.value;
          } else if (internalFieldStore2.kind === "object") {
            internalFieldStore2.isDirty.value = internalFieldStore2.startInput.value !== internalFieldStore2.input.value;
          } else {
            const startInput = internalFieldStore2.startInput.value;
            const input = internalFieldStore2.input.value;
            internalFieldStore2.isDirty.value = startInput !== input && // Hint: This check ensures that an empty string or `NaN` does not mark
            // the field as dirty if the start input was `undefined` or `null`.
            (startInput != null || input !== "" && !Number.isNaN(input));
            for (const element of internalFieldStore2.elements) {
              if (element.type === "file") {
                element.value = "";
              }
            }
          }
        });
        if (!config?.path) {
          internalFormStore.submissionId++;
          internalFormStore.isSubmitting.value = false;
          if (!config?.keepSubmitted) {
            internalFormStore.isSubmitted.value = false;
          }
          if (internalFormStore.validate === "initial") {
            validateFormInput2(internalFormStore);
          }
        }
      }
    });
  });
}

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/methods/src/setErrors/setErrors.ts
import {
  getFieldStore as getFieldStore19,
  INTERNAL as INTERNAL21
} from "./internals.js";
function setErrors(form, config) {
  const internalFieldStore = config.path ? getFieldStore19(form[INTERNAL21], config.path) : form[INTERNAL21];
  if (internalFieldStore) {
    internalFieldStore.errors.value = config.errors;
  }
}

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/methods/src/setInput/setInput.ts
import {
  batch as batch6,
  getFieldStore as getFieldStore20,
  INTERNAL as INTERNAL22,
  setFieldInput,
  validateIfRequired as validateIfRequired5
} from "./internals.js";
function setInput(form, config) {
  batch6(() => {
    const internalFormStore = form[INTERNAL22];
    const internalFieldStore = config.path ? getFieldStore20(internalFormStore, config.path) : internalFormStore;
    if (internalFieldStore) {
      setFieldInput(internalFormStore, config.path ?? [], config.input);
      validateIfRequired5(internalFormStore, internalFieldStore, "input");
    }
  });
}

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/methods/src/submit/submit.ts
import { INTERNAL as INTERNAL23 } from "./internals.js";
function submit(form) {
  form[INTERNAL23].element?.requestSubmit();
}

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/methods/src/swap/swap.ts
import {
  batch as batch7,
  getFieldStore as getFieldStore21,
  INTERNAL as INTERNAL24,
  swapItemState,
  untrack as untrack6,
  validateIfRequired as validateIfRequired6
} from "./internals.js";
function swap(form, config) {
  const internalFormStore = form[INTERNAL24];
  const internalArrayStore = getFieldStore21(internalFormStore, config.path);
  if (internalArrayStore) {
    const items = untrack6(() => internalArrayStore.items.value);
    if (config.at >= 0 && config.at <= items.length - 1 && config.and >= 0 && config.and <= items.length - 1 && config.at !== config.and) {
      batch7(() => {
        internalFormStore.validationId++;
        internalFormStore.isValidating.value = false;
        const newItems = [...items];
        const tempItemId = newItems[config.at];
        newItems[config.at] = newItems[config.and];
        newItems[config.and] = tempItemId;
        internalArrayStore.items.value = newItems;
        swapItemState(
          internalFormStore,
          internalArrayStore.children[config.at],
          internalArrayStore.children[config.and]
        );
        internalArrayStore.isTouched.value = true;
        internalArrayStore.isEdited.value = true;
        internalArrayStore.isDirty.value = internalArrayStore.startItems.value.join() !== newItems.join();
        validateIfRequired6(internalFormStore, internalArrayStore, "input");
      });
    }
  }
}

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/methods/src/validate/validate.ts
import {
  INTERNAL as INTERNAL25,
  validateFormInput as validateFormInput3
} from "./internals.js";
function validate(form, config) {
  return validateFormInput3(form[INTERNAL25], config);
}
export {
  focus,
  getDeepError,
  getDeepErrorEntries,
  getDeepErrorEntry,
  getDeepErrors,
  getDirtyInput,
  getDirtyPaths,
  getErrors,
  getInput,
  handleSubmit,
  insert,
  isDirty,
  isEdited,
  isTouched,
  isValid,
  move,
  pickDirty,
  remove,
  replace,
  reset,
  setErrors,
  setInput,
  submit,
  swap,
  validate
};
