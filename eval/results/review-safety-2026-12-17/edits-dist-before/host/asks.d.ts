export type Answer<K, T> = { by: string; n: number; key: K; value: T };
export type Asks<K, T> = {
  ask: (key: K, tries: number) => Promise<Answer<K, T>>;
  see: (place: number) => void;
  seen: () => number;
  unread: () => boolean;
  found: () => boolean;
  again: (shown: K) => Promise<Answer<K, T>>;
  now: () => number;
  accept: () => number;
  nextEdit: () => number;
  place: (answer: Answer<K, T>) => number;
};
export function createAsks<K, T>(read: (key: K) => Promise<T>): Asks<K, T>;
export function copy<T>(value: T): T;
export function sameKey(a: unknown, b: unknown): boolean;
export function messageOf(e: unknown): string;
