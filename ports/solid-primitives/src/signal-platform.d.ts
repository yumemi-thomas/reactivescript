import type { Signal } from "solid-js";
export function read<T>(accessor?: () => T): T | undefined;
export function emptySet<T>(): Set<T>;
export function control<T, R>(props: { value?: () => T | undefined; defaultValue?: () => T | undefined; onChange?: (next: T) => void },
  policy: { changed: Function; defined: Function }, normalize: (value: T | undefined) => R): Signal<R>;
export function toggleControl(pair: Signal<boolean>, enabled: () => boolean): {
  isSelected(): boolean; setIsSelected(value: boolean): void; toggle(): void;
};
