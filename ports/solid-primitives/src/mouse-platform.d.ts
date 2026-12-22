import type { MousePosition, MousePositionInside, PositionRelativeToElement } from "./mouse.js";
import type { Position } from "./utils.js";
export function scroll(): Position;
export function movement(target: EventTarget | undefined, callback: (value: MousePosition) => void, rules: object): VoidFunction;
export function inside(target: EventTarget | undefined, callback: (value: boolean) => void, rules: object): VoidFunction;
export function point(shared: boolean, target: unknown, initial: MousePositionInside, rules: object): MousePositionInside;
export function relative(element: unknown, pos: () => Position, initial: PositionRelativeToElement, compute: Function): PositionRelativeToElement;
