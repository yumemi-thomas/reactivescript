import type { InternalFieldStore } from "./internals.js";
export declare function registerElement(internalFieldStore: InternalFieldStore, element: unknown): void;
export declare function releaseElements(internalFieldStore: InternalFieldStore): void;
export declare function registerForm(internalFormStore: import("./internals.js").InternalFormStore, element: unknown): void;
/** useField's element props: one object for the field's life, `name` a getter over the accessor. */
export declare function fieldProps(name: () => string, autofocus: boolean, register: (element: any) => void, onFocus: () => void, onInput: (event: any) => void, onChange: () => void, onBlur: () => void): import("./types.js").FieldElementProps;
