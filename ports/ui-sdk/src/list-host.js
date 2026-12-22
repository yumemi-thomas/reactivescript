// List APIs are private to the Core renderer. Keep their raw values and keys distinct.
import { isServer } from "@solidjs/web"
import { createSignal, onCleanup, createProjection, createRoot, getOwner, merge, runWithOwner, untrack } from "solid-js"

export const keyOf = (owner, value) => owner.instance.api.internal.keyOf(value)
export const serialized = owner => owner.instance.api.internal.serialized()

// The default children must also be available to a custom render prop.
export function listContent(slot, body) {
  const user = merge(untrack(() => slot.user), {
    get children() { return body.content ?? body.children },
  })
  return merge(slot, { user })
}

export const isString = entry => typeof entry === "string"
export const hasType = entry => typeof entry !== "string" && "type" in entry


// PaginationList children can destructure items. A Solid projection lets the
// range change without replacing retained links or losing keyboard focus.
// As in packages/solid/src/pagination.tsx, only project a function child's range.
export function pageList(props) {
  const owner = createRoot(() => getOwner())
  let view
  return merge(props, {
    children(state) {
      const content = props.children
      if (typeof content !== "function" || !content.length) return content
      if (!view) {
        const items = runWithOwner(owner, () => createProjection(() => state.items, []))
        view = new Proxy(state, { get: (target, key) => key === "items" ? items : target[key] })
      }
      return content(view)
    },
  })
}

export const starIndices = max => Array.from({ length: max ?? 5 }, (_, index) => index + 1)
export const monthOffsets = count => Array.from({ length: Math.max(1, Math.floor(count ?? 1) || 1) }, (_, i) => i)
export { NoHydration } from "@solidjs/web"

export function itemFile(file) {
  if (!file) throw new Error("FileInputItem requires a file or a FileInputList ancestor.")
  return file
}
export const groupListener = callback => callback

// Core derives each subpart's attributes from the latest item registration.
export function itemPart(owner, item) {
  owner.instance.part("item", item)
  return { value: item.value }
}

export { Portal as TokenPortal } from "@solidjs/web"
export function prepareEditor(owner, custom) {
  owner.instance.api.internal.setCustom(custom)
  return owner
}
export const editorHTML = owner => owner.instance.get().value
export function tokenHosts(owner, changed) {
  const read = () => changed(owner.instance.api.internal.hosts())
  read()
  return owner.instance.subscribe(read)
}

// Core moves an open panel into a shared viewport after its element binds.
export function panelLocation(owner, value) {
  const { internal } = owner.instance.api
  const viewport = internal.viewportElement()
  return viewport && internal.inViewport(value) ? viewport : owner.instance.get().viewport ? "inline" : "popup"
}
export const presetId = value => JSON.stringify(value)

// Register explicit child parts during creation, including on the server.
// An effect would run too late for a root deciding whether to add its default.
export function childCount() {
  let count = 0
  const [version, setVersion] = createSignal(0, { ownedWrite: true })
  const change = n => {
    count += n
    if (!isServer) setVersion(v => v + 1)
  }
  return {
    present() { if (!isServer) version(); return count > 0 },
    add() {
      change(1)
      onCleanup(() => change(-1))
    },
  }
}
export function markChild(count) {
  count?.add()
}

export { selectAllKey } from "@ui-sdk/core/renderer"
export function prepareSelection(owner) {
  const { internal } = owner.instance.api
  if (internal.selection.needsItems(internal.hasValueIcon())) internal.prepare()
}
export const placeholderOf = owner => owner.current().placeholder ?? owner.instance.get().placeholder
export const hasChildren = props => "children" in props
