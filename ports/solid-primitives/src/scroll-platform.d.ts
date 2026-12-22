import type { Position } from "./scroll.js";
type Target = Element | Window;
export const absolute: typeof Math.abs;
export function getStyle(node: Element): CSSStyleDeclaration;
export function root(): Element;
export function hostOf(node: HTMLElement): HTMLElement | null;
export function windowTarget(target: Target): target is Window;
export function listenPosition(target: Target, read: VoidFunction, throttle: boolean): VoidFunction;
export function scrollState(target: Target | (() => Target | undefined) | undefined, throttle: boolean,
  shared: boolean, measure: (target: Target | undefined) => Position): Readonly<Position>;
export function lock(direction: Function, blocked: Function): {
  active(): boolean; push(): VoidFunction; hide(options: object): VoidFunction;
  prevent(wrapper: HTMLElement | undefined, zoom: boolean): VoidFunction;
};
