type Getter<T, R> = keyof T | ((data: T) => R);
export type Source<T, G> = { type: "item"; value: T; primitive: boolean } | { type: "section"; value: G; children: (T | G)[] };
export type Item<T> = {
  type: "item" | "section"; rawValue: T; key: string; textValue: string; level: number; disabled: boolean;
};
export type Node<T> = Item<T> & { index: number; prevKey?: string; nextKey?: string };
export type Row<T, G> = Item<T> & { type: "item" } | Item<G> & { type: "section" };
export type Collection<T> = Iterable<T> & {
  getSize(): number;
  getKeys(): Iterable<string>;
  getItem(key: string): T | undefined;
  at(index: number): T | undefined;
  getKeyAfter(key: string): string | undefined;
  getKeyBefore(key: string): string | undefined;
  getFirstKey(): string | undefined;
  getLastKey(): string | undefined;
};
export function attribute<T, R>(value: T, getter: Getter<T, R> | undefined, field: string): R | undefined;
export function unpack<T, G>(value: T | G, getter?: Getter<G, T[]>): Source<T, G>;
export function materialize<T, G>(data: Row<T, G>[]): {
  collection: Collection<Node<T | G>>;
  nodes: (Row<T, G> & { index: number; prevKey?: string; nextKey?: string })[];
  count: number;
};
export function keysOf(iterable?: Iterable<string>): string[] | undefined;
export function selectionSet(keys: string[]): Set<string>;
export function searchCollator(lang: string): Intl.Collator;
export function printable(key: string): boolean;
export function safariMac(): boolean;
export function moveTo(root: HTMLElement, key: string, virtual: boolean, scroll?: HTMLElement): void;
export function pageKey(root: HTMLElement, keys: string[], current: string, direction: number): string | undefined;
