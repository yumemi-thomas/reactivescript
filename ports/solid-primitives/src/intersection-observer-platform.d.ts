export { NotReadyError } from "solid-js";
import type { createViewportObserver } from "./contracts/intersection-observer/index.js";
export function instance(callback: IntersectionObserverCallback, options?: IntersectionObserverInit, elements?: Element[]): IntersectionObserver;
export function observe(el: Element, instance: IntersectionObserver): void;
export function attach(el: Element, instance: IntersectionObserver): void;
export function detach(el: Element, instance: IntersectionObserver): void;
export function disconnect(instance: IntersectionObserver): void;
export function entryStore(): {
  entries: readonly IntersectionObserverEntry[];
  record(entries: IntersectionObserverEntry[]): void;
  isVisible(el: Element): boolean;
};
export function viewport(make: Function, access: Function): typeof createViewportObserver;
export function decorate<F>(access: Function, extract: Function, compute: Function): F;
export { instance as replaceObserver };
