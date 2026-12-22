// Browser-only lifetime boundaries for async-options.ts, shortcuts.ts and preferences.tsx.
import { createAsyncOptions } from "@ui-sdk/core/async-options"
import { shortcuts } from "@ui-sdk/core/shortcuts"
import { isServer } from "@solidjs/web"
import { isHydrating, onCleanup, onSettled } from "solid-js"

export { createAsyncOptions as makeAsyncOptions } from "@ui-sdk/core/async-options"
export { initialApple, isApple } from "@ui-sdk/core/renderer"
export { preferencesScript } from "@ui-sdk/core"
export {
  formatShortcut as formatKeys, ariaKeyshortcuts as accessibleKeys,
  registerShortcut as registerKeys, shortcuts as registry,
} from "@ui-sdk/core/shortcuts"

export function startOptions(load, options) {
  const immediate = !!options?.immediate
  const now = immediate && !isServer && !isHydrating()
  const helper = createAsyncOptions(load, { ...options, immediate: now })
  const initial = helper.getState()
  if (immediate && !now) {
    onSettled(() => {
      if (helper.getState() === initial) helper.reload()
    })
  }
  onCleanup(() => helper.cancel())
  return { helper, initial, pending: immediate && !now }
}

// `changed` is declared `handler`: a state reached before the subscription is reported after this call returns, from
// the host's own turn (06 AC-1h, 09 MO-10g), and not once the subscription is stopped.
export function watchOptions({ helper, initial }, changed) {
  let live = true
  const stop = helper.subscribe(changed)
  queueMicrotask(() => { if (live && helper.getState() !== initial) changed() })
  return () => { live = false; stop() }
}

// Solid consumers read individual properties on a stable plain object.
export function asyncView({ helper }, state) {
  return {
    get items() { return state().items },
    get query() { return state().query },
    get status() { return state().status },
    get error() { return state().error },
    get hasMore() { return state().hasMore },
    setQuery: helper.setQuery,
    reload: helper.reload,
    loadMore: helper.loadMore,
  }
}

export const readMaybe = value => typeof value === "function" ? value() : value
export const bindKeys = (keys, handler, options) => shortcuts.register(keys, handler, options)

export function defaults(list) {
  if (!isServer) return {}
  return Object.fromEntries(list.filter(p => !p.global).map(p => [p.attribute, p.initialState.value]))
}
export function showPreferences(list, element) {
  const write = () => {
    for (const preference of list) {
      const target = preference.global ? document.documentElement : element
      target.setAttribute(preference.attribute, preference.get().value)
    }
  }
  const stops = list.map(p => p.subscribe(write))
  write()
  return () => stops.forEach(stop => stop())
}
// `changed` is declared `handler`: the first report comes after this call returns, from the host's own turn (06 AC-1h,
// 09 MO-10g), and not once the subscription is stopped.
export function observePreference(preference, changed) {
  let live = true
  const stop = preference.subscribe(changed)
  queueMicrotask(() => { if (live) changed() })
  return () => { live = false; stop() }
}
