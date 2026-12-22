// UI SDK Core renderer and Solid host operations. Adapted from packages/solid/src/use-primitive.tsx.
import { attributesFor } from "./attributes.js"
import {
  attrs, createListSnapshots, handlers, partState, present, ref, sameSlotState, sameValue,
  followed, selectedKeys, subscribe, takeOwnId, touched, writes, yieldToAuthor,
} from "@ui-sdk/core/renderer"
import { isServer } from "@solidjs/web"
import {
  $PROXY, createEffect, createMemo, createSignal, createUniqueId, isHydrating, merge, onCleanup, onSettled,
  runWithOwner, untrack,
} from "solid-js"

export { createUniqueId as uniqueId }

function sameRecord(a, b) {
  if (a === b) return true
  const keys = Object.keys(a)
  return keys.length === Object.keys(b).length && keys.every(key => key in b && sameValue(a[key], b[key]))
}

// A Solid store can update an object's fields while retaining its identity.
// Copy just the changed options so Core can distinguish two revisions.
function storeOptions() {
  const seen = new Map()
  return options => {
    for (const [key, value] of Object.entries(options)) {
      if (!value || typeof value !== "object" || Array.isArray(value) || !value[$PROXY]) continue
      const fields = Object.entries(value).flat()
      const previous = seen.get(key)
      if (previous?.source !== value) seen.set(key, { source: value, fields, value })
      else {
        if (!sameValue(previous.fields, fields)) {
          previous.fields = fields
          previous.value = { ...value }
        }
        options[key] = previous.value
      }
    }
    return options
  }
}

// Follow only the controlled keys Core selects for this part. A change of
// selected tab should leave all the other tabs' state and DOM alone.
function delivery(current, delivered) {
  const marks = new Map()
  let before
  const sync = createMemo(() => {
    const next = current()
    if (before) {
      touched(delivered(undefined, before), delivered(), key => {
        marks.get(key)?.[1](n => n + 1)
      })
    }
    before = next
  })
  return (part, named) => {
    sync()
    for (const key of followed(part, untrack(delivered), named)) {
      if (!marks.has(key)) {
        marks.set(key, runWithOwner(null, () => createSignal(0, { ownedWrite: true })))
      }
      marks.get(key)[0]()
    }
    return untrack(current)
  }
}

// Solid 2 refuses a write during an owner's cleanup (REACTIVE_WRITE_IN_OWNED_SCOPE), and Core notifies parts
// synchronously when one of them is torn down (a tab panel unregistering sets the root's store). `listen` delivers
// such a notification to its RX handler after the cleanup, as a change of its own: a handler is called outside any
// computation, cleanup included.
let tearing = 0
const teardown = fn => () => {
  tearing++
  try { fn() } finally { tearing-- }
}

export function create(primitive, options) {
  const id = `ui-sdk-${createUniqueId()}`
  const snapshot = createListSnapshots(primitive, read => runWithOwner(null, () => createMemo(read)))
  const objects = storeOptions()
  const read = () => objects(snapshot({ ...options(), id }))
  const initial = untrack(read)
  const instance = untrack(() => primitive(initial))
  onCleanup(teardown(() => instance.destroy()))
  const current = createMemo(read, { equals: sameRecord })
  // Core reads new controlled values during rendering, before usePrimitive's effect runs.
  const delivered = instance.follow(() => untrack(current))
  return { primitive, attributes: attributesFor(primitive), instance, current, initial, track: delivery(current, delivered) }
}

export const optionsOf = owner => owner.current()
export const partOptions = (owner, part, named) => owner.track(part, named)
export function deliver(owner, next) {
  const first = owner.initial
  owner.initial = undefined
  if (!first || !sameRecord(first, next)) untrack(() => owner.instance.setOptions(next))
}
export const apiOf = owner => owner.instance.api
export function withFeature(owner, feature) {
  owner.instance.use(feature)
  return owner
}
export const partOf = (owner, slot, named) => owner.instance.part(slot, named)
export const selectionOf = (part, named) => selectedKeys(part, named)

const seen = new WeakMap()
function reading(part) {
  seen.set(part, writes(part.store))
}
export function listen(part, changed) {
  let stopped = false
  const unsubscribe = subscribe(part, (live, delivered) => {
    if (delivered) return
    // During a teardown the notification lands after it (see `tearing`).
    if (tearing) queueMicrotask(() => { if (!stopped) changed(live) })
    // A controlled exit can finish synchronously while Core renders its
    // next props. Notify from the external store's scope in that case too.
    else runWithOwner(null, () => changed(live))
  })
  // A sibling may have changed the part between its first read and the subscribing effect.
  if (seen.has(part) && seen.get(part) !== writes(part.store)) changed(false)
  return () => { stopped = true; unsubscribe() }
}

export function presentOf(part, named) {
  reading(part)
  return present(part, named)
}

function styleObject(css) {
  const style = {}
  for (const declaration of css.split(";")) {
    const index = declaration.indexOf(":")
    if (index > 0) style[declaration.slice(0, index).trim()] = declaration.slice(index + 1).trim()
  }
  return style
}

export function attrsOf(part, named, user) {
  reading(part)
  takeOwnId(part, user.id)
  const own = yieldToAuthor(attrs(part, named), key => user[key] != null, key => user[key])
  const output = {}
  for (const key in own) {
    if (own[key] === undefined || (key === "id" && user.id != null)) continue
    // Core owns checkedness after binding. A spread must preserve its live form state.
    if (key === "checked") output[isServer ? "checked" : "defaultChecked"] = true
    else output[key] = key === "style" ? styleObject(own[key]) : own[key]
  }
  return output
}

// A stable state object lets a render callback hold it and track individual fields.
export function stateOf(part, named, options, tick) {
  const current = createMemo(() => {
    options()
    tick()
    const slot = part()
    reading(slot)
    return partState(slot, named())
  }, { equals: sameSlotState })
  const state = {}
  for (const key of Object.keys(untrack(current))) {
    Object.defineProperty(state, key, {
      enumerable: true,
      get: createMemo(() => current()[key], { equals: sameSlotState }),
    })
  }
  return state
}

// Two keyed items can exchange their elements in a single flush. Release a ref
// only if it still owns the same element.
const holders = new WeakMap()
function binder(part) {
  let node, held
  function release() {
    if (held && holders.get(held) === node) {
      holders.delete(held)
      held(null)
    }
    held = undefined
  }
  function attach() {
    if (!node) return
    const next = ref(untrack(part), { by: "framework", attaches: "all" })
    if (held === next) return
    release()
    held = next
    holders.set(held, node)
    held(node)
  }
  createEffect(part, () => { if (held) attach() })
  onCleanup(teardown(() => {
    release()
    node = undefined
  }))
  return el => {
    if (el === node) return
    release()
    node = el
    if (!el) return
    const ready = () => el.isConnected && !isHydrating()
    if (ready()) return attach()
    // Refs run before insertion. Measurements need connected, hydrated nodes.
    runWithOwner(null, () => onSettled(() => {
      if (node !== el) return
      if (ready()) attach()
      else queueMicrotask(() => { if (node === el) attach() })
    }))
  }
}

const eventProps = {
  beforeinput: "onBeforeInput", beforematch: "onBeforeMatch", contextmenu: "onContextMenu",
  dblclick: "onDblClick", focusin: "onFocusIn", focusout: "onFocusOut", keydown: "onKeyDown",
  keyup: "onKeyUp", mousedown: "onMouseDown", pointerdown: "onPointerDown",
  pointerenter: "onPointerEnter", pointerleave: "onPointerLeave", pointermove: "onPointerMove",
  pointerup: "onPointerUp",
}
function call(handler, event, ...extra) {
  if (Array.isArray(handler)) return handler[0](handler[1], event, ...extra)
  if (typeof handler === "function") return handler(event, ...extra)
}
export const buttonAction = handler => (event, details) => call(handler(), event, details)
const resolve = (value, state) => typeof value === "function" ? value(state) : value
const childrenOf = (value, state) => typeof value === "function" && value.length ? value(state) : value
const booleans = new Set(["hidden", "disabled", "readonly", "required", "inert", "multiple"])

// A spread's keys can change after the element mounts. Keep accessors lazy,
// especially children, which must be created inside their provider.
export function elementProps(part, readAttrs, user, state) {
  const attrs = createMemo(readAttrs, { equals: sameRecord })
  const own = {}
  const first = untrack(part)
  for (const type in first ? handlers(first) : {}) {
    const key = eventProps[type] ?? `on${type[0].toUpperCase()}${type.slice(1)}`
    own[key] = event => untrack(() => {
      call(user()[key], event)
      if (!event.defaultPrevented) handlers(part())[type]?.(event)
    })
  }
  const userRef = untrack(() => user().ref)
  if (first) {
    const bind = binder(part)
    own.ref = userRef ? [userRef, bind] : bind
  }

  function get(key) {
    if (key === $PROXY) return props
    if (typeof key !== "string" || key === "render") return
    if (key in own) return own[key]
    const rest = user()
    if (key === "children") return childrenOf(rest.children, state())
    if (key === "class") return resolve(rest.class, state())
    if (key === "style") {
      const style = resolve(rest.style, state())
      if (!("style" in untrack(attrs))) return style
      const css = attrs().style
      return css == null ? style : { ...(typeof style === "string" ? styleObject(style) : style), ...css }
    }
    if (key in untrack(attrs)) {
      const value = attrs()[key]
      return rest.render && value === "" && booleans.has(key) ? true : value
    }
    return key in rest ? rest[key] : attrs()[key]
  }
  const has = key => key === $PROXY || (typeof key === "string" && key !== "render" &&
    (key in own || key in attrs() || key in user()))
  const props = new Proxy({}, {
    get: (_, key) => get(key),
    has: (_, key) => has(key),
    ownKeys() {
      const keys = new Set([...Object.keys(attrs()), ...Object.keys(own), ...Object.keys(user())])
      keys.delete("render")
      if (!user().render) keys.delete("children")
      return [...keys]
    },
    getOwnPropertyDescriptor: (_, key) => has(key)
      ? { enumerable: true, configurable: true, get: () => get(key) }
      : undefined,
  })
  return props
}

export { childrenOf as childrenView }
export const toolbarScope = (owner, disabled) => () => owner.instance.api.internal.scopeIn(disabled)

// Value and shortcut parts without custom children display Core's platform-specific text.
export const formattedProps = props => merge(props, {
  get children() { return props.children ?? (state => state.text) },
})


export const fallbackProps = (props, fallback) => merge(props, {
  get children() { return props.children ?? fallback },
})

// Core computes fresh attribute records. Reuse the last equivalent record
// before it reaches any of the view's projections.
export function stableAttributes(read) {
  const current = createMemo(read, { equals: sameRecord })
  return { get value() { return current() } }
}
