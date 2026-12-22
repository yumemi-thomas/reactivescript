import { toasterInternals } from "@ui-sdk/core/renderer"
import { omit } from "solid-js"

export const regionAttrs = rest => omit(rest, "aria-label")
export const hasRegion = toaster => toasterInternals(toaster).hasPlacedRegion()
export function openConfirm(entry) {
  let waiting = true
  queueMicrotask(() => {
    if (!waiting) return
    waiting = false
    entry.open()
  })
  return () => {
    if (!waiting) return
    waiting = false
    entry.done()
  }
}

// Keep callback arguments stable while the keyed row receives new data.
function live(read, own = {}) {
  const has = key => key in own || key in read()
  const get = key => key in own ? own[key] : read()[key]
  return new Proxy(own, {
    get: (_, key) => get(key),
    has: (_, key) => has(key),
    ownKeys: () => [...new Set([...Reflect.ownKeys(own), ...Reflect.ownKeys(read())])],
    getOwnPropertyDescriptor: (_, key) => has(key)
      ? { enumerable: true, configurable: true, get: () => get(key) } : undefined,
  })
}
export function liveItem(read) {
  const toast = live(() => read().toast)
  return live(read, { toast })
}
