import { type Accessor, type StoreSetter } from "solid-js";
export declare function createReactiveWorker<I extends Record<string, unknown>, O extends Record<string, unknown>>(url: URL | string, schema: {
    inputs: I;
    outputs: O;
}): {
    inputs: I;
    setInputs: StoreSetter<I>;
    outputs: Readonly<O>;
    error: Accessor<ErrorEvent | null>;
};
