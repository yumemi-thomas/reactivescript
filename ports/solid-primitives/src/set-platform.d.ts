export class ReactiveCollection<T> extends Set<T> {}
export class ReactiveWeakCollection<T extends object> extends WeakSet<T> {}
export function list<T>(set: ReadonlySet<T>): T[];
export function normal<T>(items: T[]): ReadonlySet<T>;
export function weakCollection<T extends object>(items?: T[]): WeakSet<T>;
export function signalCollection<T>(items?: T[]): (() => T[]) & Set<T>;
