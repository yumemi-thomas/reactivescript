import type { PointerCallback } from "./contracts/gestures/index.js";
type Session<T> = { node: HTMLElement; read: () => T; write: (state: T) => void; cancel: VoidFunction; after: (ms: number, callback: VoidFunction) => void };
type Callback<T> = (session: Session<T>, events: PointerEvent[], event: PointerEvent) => void;
export function attach<T>(initial: T, down?: Callback<T>, move?: Callback<T>, up?: Callback<T>): (node: HTMLElement) => void;
export function listen(node: HTMLElement, down?: PointerCallback, move?: PointerCallback, up?: PointerCallback): VoidFunction;
export function now(): number;
export function hypot(x: number, y: number): number;
export function degrees(ratio: number): number;
