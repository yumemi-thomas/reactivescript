// Types of the test-only adapter (adapter.mjs). Every value keeps the type the built package declares
// (dist/index.d.ts). The hooks are re-stated with the one change the module ABI makes: an RX `ref` parameter takes a
// getter or a value from JS (E-9b), as upstream's `MaybeGetter`. The `Same` checks below fail this file if a
// re-stated signature drifts from the port's declared projection, so no type here is the adapter's own invention.
import type { FieldArrayStore, FieldStore, FormSchema, FormStore, MaybeGetter, RequiredPath, UseFieldArrayConfig, UseFieldConfig } from "../dist/index.js";
import type * as port from "../dist/index.js";

export * from "../dist/index.js";

type UseField = <TSchema extends FormSchema, TFieldPath extends RequiredPath>(form: FormStore<TSchema>, config: UseFieldConfig<TSchema, TFieldPath>) => FieldStore<TSchema, TFieldPath>;
type UseFieldArray = <TSchema extends FormSchema, TFieldArrayPath extends RequiredPath>(form: FormStore<TSchema>, config: UseFieldArrayConfig<TSchema, TFieldArrayPath>) => FieldArrayStore<TSchema, TFieldArrayPath>;
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type Assert<T extends true> = T;
export type __AdapterMatchesPort = [
  Assert<Same<typeof port.useField, UseField>>,
  Assert<Same<typeof port.useFieldArray, UseFieldArray>>,
];

export declare function useField<TSchema extends FormSchema, TFieldPath extends RequiredPath>(form: MaybeGetter<FormStore<TSchema>>, config: MaybeGetter<UseFieldConfig<TSchema, TFieldPath>>): FieldStore<TSchema, TFieldPath>;
export declare function useFieldArray<TSchema extends FormSchema, TFieldArrayPath extends RequiredPath>(form: MaybeGetter<FormStore<TSchema>>, config: MaybeGetter<UseFieldArrayConfig<TSchema, TFieldArrayPath>>): FieldArrayStore<TSchema, TFieldArrayPath>;
// Upstream's internal `unwrap`, which the adapter maps to the runtime's `ref` argument read.
export declare function unwrap<TValue>(value: MaybeGetter<TValue>): TValue;
