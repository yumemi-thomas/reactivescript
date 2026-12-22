// Exact scalar operations available to RX on both the server and the client.
// Untyped JS can pass an object even where a number was promised. Never run
// valueOf, toString or Symbol.toPrimitive on behalf of a pure calculation.
function primitive(x: unknown, name: string) {
  if ((x !== null && typeof x === "object") || typeof x === "function") {
    throw TypeError(name + " expects a primitive. Pick a field first, or use str(value) for JSON.");
  }
  return x;
}

function numeric(x: number) {
  if (typeof x !== "number") throw TypeError("Math expects numbers. Convert text with Number(text) first.");
  return x;
}

const unary = (f: (x: number) => number) => (x: number) => f(numeric(x));
const many = (f: (...xs: number[]) => number) => (...xs: number[]) => {
  for (const x of xs) numeric(x);
  return f(...xs);
};

// These tests inspect a value as given. In particular isFinite("1") is false.
const toNumber = Object.freeze(Object.assign(function toNumber(x?: unknown) {
  return arguments.length ? Number(primitive(x, "Number")) : 0;
}, {
  isFinite: Number.isFinite, isNaN: Number.isNaN,
  isInteger: Number.isInteger, isSafeInteger: Number.isSafeInteger,
}));

export const scalars = {
  String(x?: unknown) { return arguments.length ? String(primitive(x, "String")) : ""; },
  Number: toNumber,
  Boolean: (x?: unknown) => !!x,
  Infinity, NaN,
  Math: Object.freeze({
    E: Math.E, PI: Math.PI,
    abs: unary(Math.abs), ceil: unary(Math.ceil), floor: unary(Math.floor),
    round: unary(Math.round), sign: unary(Math.sign), trunc: unary(Math.trunc),
    min: many(Math.min), max: many(Math.max),
  }),
  Array: Object.freeze({ isArray: Array.isArray }),
};
