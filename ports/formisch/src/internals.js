// packages/core of Formisch at b294051f719ed8e31b42e267f53e2c40583e1dd3 (open-circle/formisch), Solid 2 build, bundled from source by build.mjs. Do not edit.

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/core/src/field/initializeFieldStore/initializeFieldStore.ts
import * as v from "valibot";

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/core/src/framework/index.solid-2.ts
import { createSignal as signal } from "solid-js";
import { createUniqueId, untrack } from "solid-js";
var framework = "solid-2";
function batch(fn) {
  return fn();
}
// @__NO_SIDE_EFFECTS__
function createSignal(initialValue) {
  const [trackVersion, setVersion] = signal(0, { ownedWrite: true });
  let currentValue = initialValue;
  let version = 0;
  return {
    get value() {
      trackVersion();
      return currentValue;
    },
    set value(nextValue) {
      if (nextValue !== currentValue) {
        currentValue = nextValue;
        setVersion(++version);
      }
    }
  };
}

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/core/src/field/initializeFieldStore/initializeFieldStore.ts
function initializeFieldStore(internalFormStore, internalFieldStore, schema, initialInput, path, nullish = false) {
  if (framework === "qwik" && schema.type === "lazy" || schema.type === "object_with_rest" || schema.type === "record" || schema.type === "tuple_with_rest" || schema.type === "promise") {
    throw new Error(`"${schema.type}" schema is not supported`);
  } else if (schema.type === "lazy") {
    initializeFieldStore(
      internalFormStore,
      internalFieldStore,
      schema.getter(void 0),
      initialInput,
      path,
      nullish
    );
  } else if (schema.type === "exact_optional" || schema.type === "nullable" || schema.type === "nullish" || schema.type === "optional" || schema.type === "undefinedable") {
    initializeFieldStore(
      internalFormStore,
      internalFieldStore,
      schema.wrapped,
      initialInput === void 0 ? v.getDefault(schema) : initialInput,
      path,
      true
    );
  } else if (schema.type === "non_nullable" || schema.type === "non_nullish" || schema.type === "non_optional") {
    initializeFieldStore(
      internalFormStore,
      internalFieldStore,
      schema.wrapped,
      initialInput,
      path,
      nullish
    );
  } else if (schema.type === "intersect" || schema.type === "union" || schema.type === "variant") {
    for (const schemaOption of schema.options) {
      initializeFieldStore(
        internalFormStore,
        internalFieldStore,
        schemaOption,
        initialInput,
        path,
        nullish
      );
    }
  } else {
    internalFieldStore.schema = schema;
    internalFieldStore.name = JSON.stringify(path);
    internalFieldStore.path = path;
    internalFieldStore.isNullish = nullish;
    const initialElements = [];
    internalFieldStore.initialElements = initialElements;
    internalFieldStore.elements = initialElements;
    internalFieldStore.errors = createSignal(null);
    internalFieldStore.isTouched = createSignal(false);
    internalFieldStore.isEdited = createSignal(false);
    internalFieldStore.isDirty = createSignal(false);
    if (schema.type === "array" || schema.type === "loose_tuple" || schema.type === "strict_tuple" || schema.type === "tuple") {
      if (internalFieldStore.kind && internalFieldStore.kind !== "array") {
        throw new Error(
          `Store initialized as "${internalFieldStore.kind}" cannot be reinitialized as "array"`
        );
      }
      internalFieldStore.kind = "array";
      if (internalFieldStore.kind === "array") {
        internalFieldStore.children ??= [];
        if (schema.type === "array") {
          if (initialInput) {
            for (
              let index = 0;
              // @ts-expect-error
              index < initialInput.length;
              index++
            ) {
              internalFieldStore.children[index] = {};
              initializeFieldStore(
                internalFormStore,
                internalFieldStore.children[index],
                schema.item,
                // @ts-expect-error
                initialInput[index],
                [...path, index]
              );
            }
          }
        } else {
          for (let index = 0; index < schema.items.length; index++) {
            internalFieldStore.children[index] = {};
            initializeFieldStore(
              internalFormStore,
              internalFieldStore.children[index],
              schema.items[index],
              // @ts-expect-error
              initialInput?.[index],
              [...path, index]
            );
          }
        }
        const arrayInput = nullish && initialInput == null ? initialInput : true;
        internalFieldStore.initialInput = createSignal(arrayInput);
        internalFieldStore.startInput = createSignal(arrayInput);
        internalFieldStore.input = createSignal(arrayInput);
        const initialItems = internalFieldStore.children.map(createUniqueId);
        internalFieldStore.initialItems = createSignal(initialItems);
        internalFieldStore.startItems = createSignal(initialItems);
        internalFieldStore.items = createSignal(initialItems);
      }
    } else if (schema.type === "loose_object" || schema.type === "object" || schema.type === "strict_object") {
      if (internalFieldStore.kind && internalFieldStore.kind !== "object") {
        throw new Error(
          `Store initialized as "${internalFieldStore.kind}" cannot be reinitialized as "object"`
        );
      }
      internalFieldStore.kind = "object";
      if (internalFieldStore.kind === "object") {
        internalFieldStore.children ??= {};
        for (const key in schema.entries) {
          internalFieldStore.children[key] ??= {};
          initializeFieldStore(
            internalFormStore,
            internalFieldStore.children[key],
            schema.entries[key],
            // @ts-expect-error
            initialInput?.[key],
            [...path, key]
          );
        }
        const objectInput = nullish && initialInput == null ? initialInput : true;
        internalFieldStore.initialInput = createSignal(objectInput);
        internalFieldStore.startInput = createSignal(objectInput);
        internalFieldStore.input = createSignal(objectInput);
      }
    } else {
      if (internalFieldStore.kind && internalFieldStore.kind !== "value") {
        throw new Error(
          `Store initialized as "${internalFieldStore.kind}" cannot be reinitialized as "value"`
        );
      }
      internalFieldStore.kind = "value";
      if (internalFieldStore.kind === "value") {
        const valueInput = initialInput === void 0 && !nullish ? internalFormStore.emptyInput[schema.type] : initialInput;
        internalFieldStore.initialInput = createSignal(valueInput);
        internalFieldStore.startInput = createSignal(valueInput);
        internalFieldStore.input = createSignal(valueInput);
      }
    }
  }
}

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/core/src/array/copyItemState/copyItemState.ts
function copyItemState(internalFormStore, fromInternalFieldStore, toInternalFieldStore) {
  batch(() => {
    untrack(() => {
      toInternalFieldStore.elements = fromInternalFieldStore.elements;
      toInternalFieldStore.errors.value = fromInternalFieldStore.errors.value;
      toInternalFieldStore.startInput.value = fromInternalFieldStore.startInput.value;
      toInternalFieldStore.input.value = fromInternalFieldStore.input.value;
      toInternalFieldStore.isTouched.value = fromInternalFieldStore.isTouched.value;
      toInternalFieldStore.isEdited.value = fromInternalFieldStore.isEdited.value;
      toInternalFieldStore.isDirty.value = fromInternalFieldStore.isDirty.value;
      if (fromInternalFieldStore.kind === "array" && toInternalFieldStore.kind === "array") {
        const fromItems = fromInternalFieldStore.items.value;
        toInternalFieldStore.startItems.value = fromInternalFieldStore.startItems.value;
        for (let index = 0; index < fromItems.length; index++) {
          if (!toInternalFieldStore.children[index]) {
            toInternalFieldStore.children[index] = {};
            initializeFieldStore(
              internalFormStore,
              toInternalFieldStore.children[index],
              // @ts-expect-error
              toInternalFieldStore.schema.item,
              void 0,
              [...toInternalFieldStore.path, index]
            );
          }
          copyItemState(
            internalFormStore,
            fromInternalFieldStore.children[index],
            toInternalFieldStore.children[index]
          );
        }
        toInternalFieldStore.items.value = fromItems;
      } else if (fromInternalFieldStore.kind === "object" && toInternalFieldStore.kind === "object") {
        for (const key in fromInternalFieldStore.children) {
          copyItemState(
            internalFormStore,
            fromInternalFieldStore.children[key],
            toInternalFieldStore.children[key]
          );
        }
      }
    });
  });
}

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/core/src/array/resetItemState/resetItemState.ts
function resetItemState(internalFormStore, internalFieldStore, input, keepStart = false) {
  batch(() => {
    const elements = [];
    if (internalFieldStore.elements === internalFieldStore.initialElements) {
      internalFieldStore.initialElements = elements;
    }
    internalFieldStore.elements = elements;
    internalFieldStore.errors.value = null;
    internalFieldStore.isTouched.value = false;
    internalFieldStore.isEdited.value = false;
    internalFieldStore.isDirty.value = false;
    if (internalFieldStore.kind === "array" || internalFieldStore.kind === "object") {
      const objectInput = internalFieldStore.isNullish && input == null ? input : true;
      if (!keepStart) {
        internalFieldStore.startInput.value = objectInput;
      }
      internalFieldStore.input.value = objectInput;
      if (internalFieldStore.kind === "array") {
        const isTuple = internalFieldStore.schema.type !== "array";
        if (input || isTuple) {
          const length = isTuple ? internalFieldStore.children.length : input.length;
          const newItems = Array.from({ length }, createUniqueId);
          if (!keepStart) {
            internalFieldStore.startItems.value = newItems;
          }
          for (let index = 0; index < length; index++) {
            const itemInput = input?.[index];
            if (internalFieldStore.children[index]) {
              resetItemState(
                internalFormStore,
                internalFieldStore.children[index],
                itemInput,
                keepStart
              );
            } else {
              internalFieldStore.children[index] = {};
              initializeFieldStore(
                internalFormStore,
                internalFieldStore.children[index],
                // @ts-expect-error
                internalFieldStore.schema.item,
                itemInput,
                [...internalFieldStore.path, index]
              );
            }
          }
          internalFieldStore.items.value = newItems;
        } else {
          if (!keepStart) {
            internalFieldStore.startItems.value = [];
          }
          internalFieldStore.items.value = [];
        }
      } else {
        for (const key in internalFieldStore.children) {
          resetItemState(
            internalFormStore,
            internalFieldStore.children[key],
            // @ts-expect-error
            input?.[key],
            keepStart
          );
        }
      }
    } else {
      const valueInput = input === void 0 && !internalFieldStore.isNullish ? internalFormStore.emptyInput[internalFieldStore.schema.type] : input;
      if (!keepStart) {
        internalFieldStore.startInput.value = valueInput;
      }
      internalFieldStore.input.value = valueInput;
    }
  });
}

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/core/src/array/swapItemState/swapItemState.ts
function swapItemState(internalFormStore, firstInternalFieldStore, secondInternalFieldStore) {
  batch(() => {
    untrack(() => {
      const tempElements = firstInternalFieldStore.elements;
      firstInternalFieldStore.elements = secondInternalFieldStore.elements;
      secondInternalFieldStore.elements = tempElements;
      const tempErrors = firstInternalFieldStore.errors.value;
      firstInternalFieldStore.errors.value = secondInternalFieldStore.errors.value;
      secondInternalFieldStore.errors.value = tempErrors;
      const tempStartInput = firstInternalFieldStore.startInput.value;
      firstInternalFieldStore.startInput.value = secondInternalFieldStore.startInput.value;
      secondInternalFieldStore.startInput.value = tempStartInput;
      const tempInput = firstInternalFieldStore.input.value;
      firstInternalFieldStore.input.value = secondInternalFieldStore.input.value;
      secondInternalFieldStore.input.value = tempInput;
      const tempIsTouched = firstInternalFieldStore.isTouched.value;
      firstInternalFieldStore.isTouched.value = secondInternalFieldStore.isTouched.value;
      secondInternalFieldStore.isTouched.value = tempIsTouched;
      const tempIsEdited = firstInternalFieldStore.isEdited.value;
      firstInternalFieldStore.isEdited.value = secondInternalFieldStore.isEdited.value;
      secondInternalFieldStore.isEdited.value = tempIsEdited;
      const tempIsDirty = firstInternalFieldStore.isDirty.value;
      firstInternalFieldStore.isDirty.value = secondInternalFieldStore.isDirty.value;
      secondInternalFieldStore.isDirty.value = tempIsDirty;
      if (firstInternalFieldStore.kind === "array" && secondInternalFieldStore.kind === "array") {
        const firstItems = firstInternalFieldStore.items.value;
        const secondItems = secondInternalFieldStore.items.value;
        const tempStartItems = firstInternalFieldStore.startItems.value;
        firstInternalFieldStore.startItems.value = secondInternalFieldStore.startItems.value;
        secondInternalFieldStore.startItems.value = tempStartItems;
        const maxLength = Math.max(firstItems.length, secondItems.length);
        for (let index = 0; index < maxLength; index++) {
          if (!firstInternalFieldStore.children[index]) {
            firstInternalFieldStore.children[index] = {};
            initializeFieldStore(
              internalFormStore,
              firstInternalFieldStore.children[index],
              // @ts-expect-error
              firstInternalFieldStore.schema.item,
              void 0,
              [...firstInternalFieldStore.path, index]
            );
          }
          if (!secondInternalFieldStore.children[index]) {
            secondInternalFieldStore.children[index] = {};
            initializeFieldStore(
              internalFormStore,
              secondInternalFieldStore.children[index],
              // @ts-expect-error
              secondInternalFieldStore.schema.item,
              void 0,
              [...secondInternalFieldStore.path, index]
            );
          }
          swapItemState(
            internalFormStore,
            firstInternalFieldStore.children[index],
            secondInternalFieldStore.children[index]
          );
        }
        firstInternalFieldStore.items.value = secondItems;
        secondInternalFieldStore.items.value = firstItems;
      } else if (firstInternalFieldStore.kind === "object" && secondInternalFieldStore.kind === "object") {
        for (const key in firstInternalFieldStore.children) {
          swapItemState(
            internalFormStore,
            firstInternalFieldStore.children[key],
            secondInternalFieldStore.children[key]
          );
        }
      }
    });
  });
}

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/core/src/field/focusFieldElement/focusFieldElement.ts
function focusFieldElement(internalFieldStore) {
  for (const element of internalFieldStore.elements) {
    element.focus();
    if (element.getRootNode().activeElement === element) {
      return true;
    }
  }
  return false;
}

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/core/src/field/walkFieldStore/walkFieldStore.ts
function walkFieldStore(internalFieldStore, callback) {
  if (callback(internalFieldStore)) {
    return true;
  }
  if (internalFieldStore.kind === "array") {
    for (let index = 0; index < internalFieldStore.items.value.length; index++) {
      if (walkFieldStore(internalFieldStore.children[index], callback)) {
        return true;
      }
    }
  } else if (internalFieldStore.kind === "object") {
    for (const key in internalFieldStore.children) {
      if (walkFieldStore(internalFieldStore.children[key], callback)) {
        return true;
      }
    }
  }
  return false;
}

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/core/src/field/getFieldBool/getFieldBool.ts
// @__NO_SIDE_EFFECTS__
function getFieldBool(internalFieldStore, type) {
  return walkFieldStore(
    internalFieldStore,
    (internalFieldStore2) => Boolean(internalFieldStore2[type].value)
  );
}

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/core/src/field/getDirtyFieldInput/getDirtyFieldInput.ts
// @__NO_SIDE_EFFECTS__
function getDirtyFieldInput(internalFieldStore, dirtyOnly = true) {
  if (dirtyOnly && !getFieldBool(internalFieldStore, "isDirty")) {
    return void 0;
  }
  if (internalFieldStore.kind === "array") {
    if (internalFieldStore.input.value) {
      const value = [];
      for (let index = 0; index < internalFieldStore.items.value.length; index++) {
        value[index] = /* @__PURE__ */ getDirtyFieldInput(
          internalFieldStore.children[index],
          false
        );
      }
      return value;
    }
    return internalFieldStore.input.value;
  }
  if (internalFieldStore.kind === "object") {
    if (internalFieldStore.input.value) {
      const value = {};
      for (const key in internalFieldStore.children) {
        const child = internalFieldStore.children[key];
        if (!dirtyOnly || getFieldBool(child, "isDirty")) {
          value[key] = /* @__PURE__ */ getDirtyFieldInput(child, dirtyOnly);
        }
      }
      return value;
    }
    return internalFieldStore.input.value;
  }
  return internalFieldStore.input.value;
}

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/core/src/field/getFieldInput/getFieldInput.ts
// @__NO_SIDE_EFFECTS__
function getFieldInput(internalFieldStore) {
  if (internalFieldStore.kind === "array") {
    if (internalFieldStore.input.value) {
      const value = [];
      for (let index = 0; index < internalFieldStore.items.value.length; index++) {
        value[index] = /* @__PURE__ */ getFieldInput(internalFieldStore.children[index]);
      }
      return value;
    }
    return internalFieldStore.input.value;
  }
  if (internalFieldStore.kind === "object") {
    if (internalFieldStore.input.value) {
      const value = {};
      for (const key in internalFieldStore.children) {
        value[key] = /* @__PURE__ */ getFieldInput(internalFieldStore.children[key]);
      }
      return value;
    }
    return internalFieldStore.input.value;
  }
  return internalFieldStore.input.value;
}

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/core/src/field/getElementInput/getElementInput.ts
// @__NO_SIDE_EFFECTS__
function getElementInput(element, internalFieldStore) {
  if (element.options && internalFieldStore.kind === "array") {
    return [...element.options].filter((option) => option.selected && !option.disabled).map((option) => option.value);
  }
  if (element.type === "checkbox") {
    if (internalFieldStore.kind === "array") {
      return Array.from(
        document.getElementsByName(element.name)
      ).filter(
        (option) => (
          // Only input elements can have a truthy `checked`, so no further
          // type checks are necessary to filter out other elements sharing
          // the same name.
          option.checked && !option.disabled && option.form === element.form
        )
      ).map((option) => option.value);
    }
    return element.checked;
  }
  if (element.type === "radio") {
    if (element.checked) {
      return element.value;
    }
    return untrack(() => getFieldInput(internalFieldStore));
  }
  if (element.type === "file") {
    if (internalFieldStore.kind === "array") {
      return [
        // @ts-expect-error
        ...element.files
      ];
    }
    return element.files[0];
  }
  return element.value;
}

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/core/src/field/getFieldStore/getFieldStore.ts
// @__NO_SIDE_EFFECTS__
function getFieldStore(internalFormStore, path) {
  let internalFieldStore = internalFormStore;
  for (const key of path) {
    if (internalFieldStore.kind === "array" && // @ts-expect-error
    untrack(() => internalFieldStore.items.value)[key] === void 0) {
      return void 0;
    }
    internalFieldStore = internalFieldStore.children?.[key];
    if (!internalFieldStore) {
      throw new Error(`No field store found at path ${JSON.stringify(path)}`);
    }
  }
  return internalFieldStore;
}

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/core/src/field/setFieldBool/setFieldBool.ts
function setFieldBool(internalFieldStore, type, bool) {
  batch(() => {
    untrack(() => {
      walkFieldStore(internalFieldStore, (internalFieldStore2) => {
        internalFieldStore2[type].value = bool;
      });
    });
  });
}

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/core/src/field/setFieldInput/setFieldInput.ts
function setNestedInput(internalFormStore, internalFieldStore, input) {
  internalFieldStore.isTouched.value = true;
  internalFieldStore.isEdited.value = true;
  if (internalFieldStore.kind === "array") {
    const arrayInput = input ?? [];
    const items = internalFieldStore.items.value;
    const length = internalFieldStore.schema.type === "array" ? arrayInput.length : internalFieldStore.children.length;
    if (length < items.length) {
      internalFieldStore.items.value = items.slice(0, length);
    } else if (length > items.length) {
      for (let index = items.length; index < length; index++) {
        if (internalFieldStore.children[index]) {
          resetItemState(
            internalFormStore,
            internalFieldStore.children[index],
            // @ts-expect-error
            arrayInput[index],
            true
          );
        } else {
          internalFieldStore.children[index] = {};
          initializeFieldStore(
            internalFormStore,
            internalFieldStore.children[index],
            // @ts-expect-error
            internalFieldStore.schema.item,
            // @ts-expect-error
            arrayInput[index],
            [...internalFieldStore.path, index]
          );
        }
      }
      internalFieldStore.items.value = [
        ...items,
        ...Array.from({ length: length - items.length }, createUniqueId)
      ];
    }
    for (let index = 0; index < length; index++) {
      setNestedInput(
        internalFormStore,
        internalFieldStore.children[index],
        // @ts-expect-error
        arrayInput[index]
      );
    }
    internalFieldStore.input.value = input == null ? input : true;
    internalFieldStore.isDirty.value = internalFieldStore.startInput.value !== internalFieldStore.input.value || internalFieldStore.startItems.value.length !== internalFieldStore.items.value.length;
  } else if (internalFieldStore.kind === "object") {
    for (const key in internalFieldStore.children) {
      setNestedInput(
        internalFormStore,
        internalFieldStore.children[key],
        // @ts-expect-error
        input?.[key]
      );
    }
    internalFieldStore.input.value = input == null ? input : true;
    internalFieldStore.isDirty.value = internalFieldStore.startInput.value !== internalFieldStore.input.value;
  } else {
    internalFieldStore.input.value = input;
    const startInput = internalFieldStore.startInput.value;
    internalFieldStore.isDirty.value = startInput !== input && // Hint: This check ensures that an empty string or `NaN` does not mark
    // the field as dirty if the start input was `undefined` or `null`.
    (startInput != null || input !== "" && !Number.isNaN(input));
  }
}
function setFieldInput(internalFormStore, path, input) {
  batch(() => {
    untrack(() => {
      let internalFieldStore = internalFormStore;
      for (let index = 0; index < path.length; index++) {
        internalFieldStore = internalFieldStore.children[path[index]];
        if (index < path.length - 1) {
          internalFieldStore.input.value = true;
          internalFieldStore.isDirty.value = internalFieldStore.startInput.value !== internalFieldStore.input.value || internalFieldStore.kind === "array" && internalFieldStore.startItems.value.join() !== internalFieldStore.items.value.join();
        }
      }
      internalFormStore.validationId++;
      internalFormStore.isValidating.value = false;
      setNestedInput(internalFormStore, internalFieldStore, input);
    });
  });
}

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/core/src/field/setInitialFieldInput/setInitialFieldInput.ts
function setInitialFieldInput(internalFormStore, internalFieldStore, initialInput) {
  batch(() => {
    if (internalFieldStore.kind === "array") {
      internalFieldStore.initialInput.value = initialInput == null ? initialInput : true;
      const initialArrayInput = initialInput ?? [];
      const length = internalFieldStore.schema.type === "array" ? initialArrayInput.length : internalFieldStore.children.length;
      if (length > internalFieldStore.children.length) {
        for (let index = internalFieldStore.children.length; index < length; index++) {
          internalFieldStore.children[index] = {};
          initializeFieldStore(
            internalFormStore,
            internalFieldStore.children[index],
            // @ts-expect-error
            internalFieldStore.schema.item,
            // @ts-expect-error
            initialArrayInput[index],
            [...internalFieldStore.path, index]
          );
        }
      }
      internalFieldStore.initialItems.value = Array.from({ length }, createUniqueId);
      for (let index = 0; index < internalFieldStore.children.length; index++) {
        setInitialFieldInput(
          internalFormStore,
          internalFieldStore.children[index],
          // @ts-expect-error
          initialArrayInput[index]
        );
      }
    } else if (internalFieldStore.kind === "object") {
      internalFieldStore.initialInput.value = initialInput == null ? initialInput : true;
      for (const key in internalFieldStore.children) {
        setInitialFieldInput(
          internalFormStore,
          internalFieldStore.children[key],
          // @ts-expect-error
          initialInput?.[key]
        );
      }
    } else {
      internalFieldStore.initialInput.value = initialInput === void 0 && !internalFieldStore.isNullish ? internalFormStore.emptyInput[internalFieldStore.schema.type] : initialInput;
    }
  });
}

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/core/src/form/createFormStore/createFormStore.ts
var DEFAULT_EMPTY_INPUT = { string: "" };
// @__NO_SIDE_EFFECTS__
function createFormStore(config, parse) {
  const store = {};
  store.emptyInput = { ...DEFAULT_EMPTY_INPUT, ...config.emptyInput };
  store.validationId = 0;
  store.submissionId = 0;
  store.validate = config.validate ?? "submit";
  store.revalidate = config.revalidate ?? "input";
  store.parse = parse;
  store.isSubmitting = createSignal(false);
  store.isSubmitted = createSignal(false);
  store.isValidating = createSignal(false);
  initializeFieldStore(
    store,
    store,
    config.schema,
    config.initialInput,
    []
  );
  return store;
}

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/core/src/form/decodeFormData/decodeFormData.ts
var NUMBER_REGEX = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/u;
var ISO_DATE_TIME_REGEX = (
  // eslint-disable-next-line security/detect-unsafe-regex
  /^\d{4}-(?:0[1-9]|1[0-2])-(?:[12]\d|0[1-9]|3[01])T(?:0\d|1\d|2[0-3]):[0-5]\d(?::[0-5]\d(?:\.\d+)?)?$/u
);
var MAX_ARRAY_LENGTH = 5e3;
function unwrapSchema(schema) {
  switch (schema.type) {
    case "exact_optional":
    case "nullable":
    case "nullish":
    case "optional":
    case "undefinedable":
    case "non_nullable":
    case "non_nullish":
    case "non_optional":
      return unwrapSchema(schema.wrapped);
    case "lazy":
      return unwrapSchema(schema.getter(void 0));
    default:
      return schema;
  }
}
function getChildSchema(schema, key) {
  if (schema) {
    const unwrapped = unwrapSchema(schema);
    if (unwrapped.type === "object" || unwrapped.type === "loose_object" || unwrapped.type === "strict_object") {
      return unwrapped.entries[key];
    }
    if (unwrapped.type === "array") {
      return unwrapped.item;
    }
    if (unwrapped.type === "tuple" || unwrapped.type === "loose_tuple" || unwrapped.type === "strict_tuple") {
      return unwrapped.items[key];
    }
    if (unwrapped.type === "union" || unwrapped.type === "intersect" || unwrapped.type === "variant") {
      for (const option of unwrapped.options) {
        const childSchema = getChildSchema(option, key);
        if (childSchema !== void 0) {
          return childSchema;
        }
      }
    }
  }
}
function decodeDate(value) {
  if (!value || value === "null") {
    return null;
  }
  if (value === "undefined") {
    return void 0;
  }
  if (ISO_DATE_TIME_REGEX.test(value)) {
    return /* @__PURE__ */ new Date(`${value}Z`);
  }
  return new Date(value);
}
function decodeBoolean(value) {
  if (!value || value === "null") {
    return null;
  }
  if (value === "undefined") {
    return void 0;
  }
  return !(value === "false" || value === "off" || value === "0");
}
function decodeNumber(value) {
  if (!value || value === "null") {
    return null;
  }
  if (value === "undefined") {
    return void 0;
  }
  if (NUMBER_REGEX.test(value)) {
    return Number(value);
  }
  return NaN;
}
function decodeBigint(value) {
  if (!value || value === "null") {
    return null;
  }
  if (value === "undefined") {
    return void 0;
  }
  try {
    return BigInt(value);
  } catch {
    return value;
  }
}
function decodeValue(value, schema) {
  if (typeof value !== "string" || !schema) {
    return value;
  }
  switch (unwrapSchema(schema).type) {
    case "number":
      return decodeNumber(value);
    case "boolean":
      return decodeBoolean(value);
    case "date":
      return decodeDate(value);
    case "bigint":
      return decodeBigint(value);
    default:
      return value;
  }
}
function fillDefaults(schema, parent, key) {
  const unwrappedSchema = unwrapSchema(schema);
  if (unwrappedSchema.type === "boolean") {
    if (parent[key] === void 0) {
      parent[key] = false;
    }
  } else if (unwrappedSchema.type === "array") {
    if (Array.isArray(parent[key])) {
      for (let index = 0; index < parent[key].length; index++) {
        fillDefaults(unwrappedSchema.item, parent[key], index);
      }
    } else {
      parent[key] = [];
    }
  } else if (unwrappedSchema.type === "tuple" || unwrappedSchema.type === "loose_tuple" || unwrappedSchema.type === "strict_tuple") {
    if (Array.isArray(parent[key])) {
      for (let index = 0; index < unwrappedSchema.items.length; index++) {
        fillDefaults(unwrappedSchema.items[index], parent[key], index);
      }
    }
  } else if (unwrappedSchema.type === "object" || unwrappedSchema.type === "loose_object" || unwrappedSchema.type === "strict_object") {
    if (parent[key] && typeof parent[key] === "object") {
      for (const entryKey in unwrappedSchema.entries) {
        fillDefaults(unwrappedSchema.entries[entryKey], parent[key], entryKey);
      }
    }
  } else if (unwrappedSchema.type === "union" || unwrappedSchema.type === "intersect" || unwrappedSchema.type === "variant") {
    for (const option of unwrappedSchema.options) {
      fillDefaults(option, parent, key);
    }
  }
}
// @__NO_SIDE_EFFECTS__
function decodeFormData(schema, formData) {
  const values = {};
  formData.forEach((value, key) => {
    let path = null;
    try {
      path = JSON.parse(key);
    } catch {
    }
    if (Array.isArray(path) && path.length > 0 && (typeof value === "string" || value.size > 0 || value.name !== "")) {
      let parentValue = values;
      let parentSchema = schema;
      for (let index = 0; index < path.length; index++) {
        const segment = path[index];
        if (typeof segment !== "string" && typeof segment !== "number" || segment === "" || segment === "__proto__" || segment === "prototype" || segment === "constructor") {
          break;
        }
        if (Array.isArray(parentValue)) {
          if (typeof segment === "string") {
            break;
          }
          if (segment >= MAX_ARRAY_LENGTH) {
            throw new Error(
              `Array exceeds the maximum length of ${MAX_ARRAY_LENGTH}`
            );
          }
        }
        const childSchema = getChildSchema(parentSchema, segment);
        if (index === path.length - 1) {
          const unwrappedSchema = childSchema && unwrapSchema(childSchema);
          if (unwrappedSchema && unwrappedSchema.type === "array") {
            parentValue[segment] ??= [];
            parentValue[segment].push(decodeValue(value, unwrappedSchema.item));
          } else {
            parentValue[segment] = decodeValue(value, childSchema);
          }
        } else {
          if (parentValue[segment] == null) {
            const schemaType = childSchema && unwrapSchema(childSchema).type;
            parentValue[segment] = schemaType === "array" || schemaType === "tuple" || schemaType === "loose_tuple" || schemaType === "strict_tuple" ? [] : {};
          } else if (typeof parentValue[segment] !== "object") {
            break;
          }
          parentValue = parentValue[segment];
          parentSchema = childSchema;
        }
      }
    }
  });
  fillDefaults(schema, { values }, "values");
  return values;
}

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/core/src/form/validateFormInput/validateFormInput.ts
async function validateFormInput(internalFormStore, config) {
  const validationId = ++internalFormStore.validationId;
  internalFormStore.isValidating.value = true;
  try {
    const result = await internalFormStore.parse(
      untrack(() => getFieldInput(internalFormStore))
    );
    if (internalFormStore.validationId !== validationId) {
      return result;
    }
    let rootErrors;
    let nestedErrors;
    if (result.issues) {
      nestedErrors = {};
      for (const issue of result.issues) {
        if (issue.path) {
          const path = [];
          for (const pathItem of issue.path) {
            const key = pathItem.key;
            const keyType = typeof key;
            const itemType = pathItem.type;
            if (keyType !== "string" && keyType !== "number" || itemType === "map" || itemType === "set") {
              break;
            }
            path.push(key);
          }
          const name = JSON.stringify(path);
          const fieldErrors = nestedErrors[name];
          if (fieldErrors) {
            fieldErrors.push(issue.message);
          } else {
            nestedErrors[name] = [issue.message];
          }
        } else {
          if (rootErrors) {
            rootErrors.push(issue.message);
          } else {
            rootErrors = [issue.message];
          }
        }
      }
    }
    let shouldFocus = config?.shouldFocus ?? false;
    batch(() => {
      untrack(() => {
        walkFieldStore(internalFormStore, (internalFieldStore) => {
          if (internalFieldStore.path.length === 0) {
            internalFieldStore.errors.value = rootErrors ?? null;
          } else {
            const fieldErrors = nestedErrors?.[internalFieldStore.name] ?? null;
            internalFieldStore.errors.value = fieldErrors;
            if (shouldFocus && fieldErrors && focusFieldElement(internalFieldStore)) {
              shouldFocus = false;
            }
          }
        });
      });
      if (internalFormStore.validationId === validationId) {
        internalFormStore.isValidating.value = false;
      }
    });
    return result;
  } catch (error) {
    if (internalFormStore.validationId === validationId) {
      internalFormStore.isValidating.value = false;
    }
    throw error;
  }
}

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/core/src/form/validateIfRequired/validateIfRequired.ts
function validateIfRequired(internalFormStore, internalFieldStore, validationMode) {
  if (validationMode === (internalFormStore.validate === "initial" || (internalFormStore.validate === "submit" ? untrack(() => internalFormStore.isSubmitted.value) : untrack(() => getFieldBool(internalFieldStore, "errors"))) ? internalFormStore.revalidate : internalFormStore.validate)) {
    validateFormInput(internalFormStore);
  }
}

// .cache/formisch-b294051f719ed8e31b42e267f53e2c40583e1dd3/packages/core/src/values.ts
var INTERNAL = "~internal";
export {
  DEFAULT_EMPTY_INPUT,
  INTERNAL,
  batch,
  copyItemState,
  createFormStore,
  createUniqueId as createId,
  createSignal,
  decodeFormData,
  focusFieldElement,
  framework,
  getDirtyFieldInput,
  getElementInput,
  getFieldBool,
  getFieldInput,
  getFieldStore,
  initializeFieldStore,
  resetItemState,
  setFieldBool,
  setFieldInput,
  setInitialFieldInput,
  swapItemState,
  untrack,
  validateFormInput,
  validateIfRequired,
  walkFieldStore
};
