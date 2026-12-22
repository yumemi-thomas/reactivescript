import type { Owner } from "solid-js";
type Parent = Owner | null;
type Factory<T> = (dispose: VoidFunction) => T;
export function current(): Parent;
export const server: boolean;
export function hydrating(): boolean;
export function branch<T>(factory: Factory<T>, owners: Parent[]): T;
export function disposable(factory: Factory<void>, owners: Parent[]): VoidFunction;
export function callbackAt<T extends (...args: any[]) => any>(callback: T, owner: Parent): T;
export function singleton<T>(factory: Factory<T>, parent: Parent, fresh: () => boolean): () => T;
export function pool<A, T>(
  factory: (arg: () => A, active: () => boolean, dispose: VoidFunction) => T,
  limit: number, rules: { without: Function; trim: Function; keep: Function },
): (...args: void extends A ? [arg?: A] : [arg: A]) => T;
