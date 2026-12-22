import { scalars } from "../compile/scalars.ts";

export const MATH = new Set(Object.keys(scalars.Math));
/** The namespaces RX exposes a part of: only these members, never the ambient object. */
export const NAMESPACES = new Map([["Math", MATH], ["Array", new Set(["isArray"])]]);
export const SCALAR_BUILTINS = new Set(["len", "str", "sum", "every", "indexOf", "String", "Number", "Boolean"]);
export const BUILTINS = new Set([...SCALAR_BUILTINS, "map", "filter", "fail", "fetch", "Infinity", "NaN", "Math", "Array"]);
