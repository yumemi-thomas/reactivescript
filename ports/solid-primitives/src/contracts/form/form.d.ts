import type { FieldsConfig, FormReturn, FormConfig } from "./types.js";
export type { ValidatorFn, FieldConfig, FieldsConfig, FormField, FormReturn, FormConfig, } from "./types.js";
export declare function toFormData(values: Record<string, unknown>): FormData;
export declare function createForm<C extends FieldsConfig>(config: FormConfig<C>): FormReturn<C>;
