import type { PointerListItem, PointerStateWithActive } from "./pointer.js";
export function handlers(config: object, rules: object): void;
export function perPointer(config: object, rules: object): void;
export function pointerPositionSignal(config: object, rules: object): () => PointerStateWithActive;
export function pointerList(config: object, rules: object): () => (() => PointerListItem)[];
export function directive<T>(input: T, read: (() => unknown) | undefined, hover: boolean, rules: object): T extends Element ? void : (element: Element) => void;
