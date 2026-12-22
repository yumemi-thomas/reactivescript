export type ResizeHandler<T extends Element = Element> =
  (rect: DOMRectReadOnly, target: T, entry: ResizeObserverEntry & { readonly target: T }) => void;
export type Callback<T extends Element> = (entries: (ResizeObserverEntry & { readonly target: T })[], instance: ResizeObserver) => void;
export type Refs<T> = T | null | undefined | (T | null | undefined)[];
export type Targets<T> = Refs<T> | (() => Refs<T>);
type Size = { width: number; height: number };
type MaybeElement = Element | null | undefined | false;
type Input = Element | (() => MaybeElement);

export function browser(): Window | undefined;
export function round(v: number): number;
export function refs<T extends Element>(targets: Targets<T>): T[];
export function observer<T extends Element>(callback: Callback<T>, options?: ResizeObserverOptions):
  { observe(ref: T): void; unobserve(ref: T): void };
export function observeMany<T extends Element>(
  callback: ResizeHandler<T>, options: ResizeObserverOptions | undefined,
  measure: (rect: DOMRectReadOnly, previous?: Size) => Size | undefined,
  diff: (next: Element[], prev: Element[]) => { add: Element[]; remove: Element[] },
): (targets: T[]) => void;
export function listen<T>(visual: boolean, frame: boolean, read: () => T, callback: (next: T) => void): VoidFunction;
export function viewport<T>(visual: boolean, frame: boolean, shared: boolean, initial: T, read: () => T): Readonly<T>;
export function current(input: Input): MaybeElement;
export function element<T>(input: Input, read: (target: MaybeElement) => T):
  { size: Readonly<T>; watch(target: MaybeElement): VoidFunction | undefined };
