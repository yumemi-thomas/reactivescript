import type { OrientationState, OrientationType } from "./orientation.js";
export function subscribe(type: (angle: number) => OrientationType, notify: (state: OrientationState) => void): VoidFunction;
export function observe(type: (angle: number) => OrientationType): { angle: () => number; type: () => OrientationType };
