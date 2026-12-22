export class Cache<T> {
  constructor(ctor?: MapConstructor | WeakMapConstructor);
  track(key: T): void;
  dirty(key: T): void;
  dirtyAll(): void;
}
export function pair(settings: object): [() => undefined, VoidFunction];
export function cache<T>(ctor: WeakMapConstructor | MapConstructor | undefined, settings: object):
  [(key: T) => undefined, (key: T) => void, VoidFunction];
