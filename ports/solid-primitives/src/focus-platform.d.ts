export function walk(root: HTMLElement, from: Element | undefined, filter: (node: Element, current: Node) => number): TreeWalker;
export function displayed(element: Element): boolean;
export function radio(node: Node): node is HTMLInputElement;
export function siblings(element: HTMLInputElement): HTMLInputElement[];
type EventHandler = ((event: Event) => void) | undefined;
type Keep = (event: Event, target: Element, active: Element | null) => boolean;
type Target = () => HTMLElement | undefined | null;
type Move<T> = (options?: T) => HTMLElement | undefined;
export type Group<T> = { focusNext: Move<T>, focusPrevious: Move<T>, focusFirst: Move<T>, focusLast: Move<T> };
export function read<T>(value: T | (() => T)): T | undefined;
export function element(target: EventTarget | undefined | null): Element | undefined;
export function typeOfInput(target: Element): string;
export function deferFocus(el: HTMLElement): VoidFunction;
export function directive(accept: (element: HTMLElement) => boolean): (element: HTMLElement) => void;
export function focusListeners(el: Element, change: (active: boolean) => void, capture: boolean): VoidFunction;
export function focusState(): {
  readonly active: boolean; readonly revision: number;
  attach(tracked: unknown, current: unknown): VoidFunction | undefined;
};
export function press(el: HTMLElement, keep: Keep): VoidFunction;
export function pressRef(keep: Keep): (element: HTMLElement) => void;
export function group<T>(ref: Target, defaults: (() => T) | undefined, build: (root: HTMLElement, options?: T) => TreeWalker): Group<T>;
export function groupKeys<T>(root: HTMLElement, commands: Group<T>, key: (event: KeyboardEvent, inside: boolean) => string | undefined): VoidFunction;
export function restore(root: Target, resolve: Target, final: EventHandler, enabled: () => boolean, name: string): VoidFunction;
export function trap(root: HTMLElement, watch: boolean, targets: (nodes: HTMLElement[]) => HTMLElement[],
  first: Target, initial: EventHandler, final: Target, restoreEnabled: () => boolean, onFinal: EventHandler): VoidFunction;
