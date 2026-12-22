export function connect(bindings: object): Omit<typeof import("./contracts/floating/index.js"), "createFloating" | "getSizeCssVars" | "getOppositePlacement" | "computePositionFromRects">;

export { makeAutoUpdate as startMakeAutoUpdate } from "./contracts/floating/index.js";
export function pixel(value: number): number;
