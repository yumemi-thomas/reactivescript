type Stage<T> = {
  readonly requested: boolean;
  readonly visible: number;
  readonly entered: number;
  readonly exited: number;
  readonly element: Element | undefined | null;
  readonly item: T | undefined;
  ref(el: Element | null): void;
  sync(next: T | undefined, mounted: boolean): void;
  finish(id: number, mounted: () => boolean): void;
  show(id: number): void;
  enter(id: number): void;
};
export const infinite: number;
export function milliseconds(delay?: number | (() => number)): number;
export function stage<T>(
  item: () => T | undefined, initialEnter: boolean,
  present: (item: unknown) => boolean, reconcile: (previous: unknown, next: unknown, mounted: boolean) => string,
): Stage<T>;
export function completion(generation: () => number, resolve: (event?: Event) => void):
  { done(event?: Event): void; bindDone(): (event?: Event) => void };
export function frame(ready: VoidFunction): VoidFunction;
export function settle(
  element: Element | undefined | null, duration: number, limit: number,
  blocking: (animation: Animation) => boolean, finish: VoidFunction,
): VoidFunction;
