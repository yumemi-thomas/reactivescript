import { scalars } from "../compile/scalars.ts";

export const MATH = new Set(Object.keys(scalars.Math));
export const SCALAR_BUILTINS = new Set(["len", "str", "sum", "every", "indexOf", "String", "Number", "Boolean"]);
export const BUILTINS = new Set([...SCALAR_BUILTINS, "map", "filter", "fail", "fetch", "Infinity", "NaN", "Math"]);
