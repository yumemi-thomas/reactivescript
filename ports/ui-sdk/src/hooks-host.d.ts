import type { PreferenceLike } from "@ui-sdk/core"
import type { AsyncOptions, AsyncOptionsOptions, AsyncOptionsState, AsyncOptionsContext } from "@ui-sdk/core/async-options"
import type { ShortcutHandler, ShortcutOptions } from "@ui-sdk/core/shortcuts"
export { createAsyncOptions as makeAsyncOptions } from "@ui-sdk/core/async-options"
export { initialApple, isApple } from "@ui-sdk/core/renderer"
export { preferencesScript } from "@ui-sdk/core"
export {
  formatShortcut as formatKeys, ariaKeyshortcuts as accessibleKeys,
  registerShortcut as registerKeys, shortcuts as registry,
} from "@ui-sdk/core/shortcuts"
export type { PreferenceLike, AsyncOptionsOptions, ShortcutHandler }
export type Loader<T> = (query: string, options: AsyncOptionsContext) => Promise<T[] | { items: T[]; hasMore?: boolean }>
export type Started<T> = { helper: AsyncOptions<T>; initial: AsyncOptionsState<T>; pending: boolean }
export type OptionsView<T> = Readonly<AsyncOptionsState<T>> & Pick<AsyncOptions<T>, "setQuery" | "reload" | "loadMore">
export type Preference<T> = { initialState: T; get(): T; subscribe(listener: () => void): () => void }
export declare function startOptions<T>(load: Loader<T>, options?: AsyncOptionsOptions): Started<T>
export declare function watchOptions<T>(owner: Started<T>, changed: () => void): () => void
export declare function asyncView<T>(owner: Started<T>, state: () => AsyncOptionsState<T>): OptionsView<T>
export declare function readMaybe<T>(value: T | (() => T)): T
export declare function bindKeys(keys: string, handler: ShortcutHandler, options?: ShortcutOptions): () => void
export declare function defaults(list: readonly PreferenceLike[]): Record<string, string>
export declare function showPreferences(list: readonly PreferenceLike[], element: HTMLDivElement): () => void
export declare function observePreference<T>(preference: Preference<T>, changed: () => void): () => void
