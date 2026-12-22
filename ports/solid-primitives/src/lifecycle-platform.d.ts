export function observing(): boolean;
type Install<T extends Element> = (el: T, stop: VoidFunction) => VoidFunction;
export function ownedRefs<T extends Element>(attach: Install<T>, returnStop: true): (el: T) => VoidFunction;
export function ownedRefs<T extends Element>(attach: Install<T>, returnStop: false): (el: T) => void;
export function watch(el: Element, connected: (el: Element) => boolean, notify: VoidFunction): VoidFunction;
export function readOnSettled(pending: boolean, ready: boolean): boolean;
