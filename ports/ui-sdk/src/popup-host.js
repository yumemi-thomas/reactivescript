// Solid portal positioning and controller ownership. Adapted from packages/solid/src/popup.tsx
// and controller-target.ts. The caller owns registration through a ReactiveScript effect.
import { renderedAt } from "@ui-sdk/core/renderer"
import { Portal } from "@solidjs/web"
import { children, createComponent, createSignal, runWithOwner, untrack } from "solid-js"

export { portalTarget } from "@ui-sdk/core/renderer"

const controllers = new WeakMap()
function entry(controller) {
  let target = controllers.get(controller)
  if (!target) {
    target = runWithOwner(null, () => createSignal(undefined, { ownedWrite: true }))
    controllers.set(controller, target)
  }
  return target
}
export function register(controller, owner) {
  if (!controller) return
  const [get, set] = entry(controller)
  // A trigger outside its owner must first hydrate as the server's plain button.
  let active = true
  queueMicrotask(() => { if (active) set(() => owner) })
  return () => {
    active = false
    if (untrack(get) === owner) set(undefined)
  }
}
export const targetOf = controller => controller ? entry(controller)[0]() : undefined

export function PopupPortal(props) {
  let place
  const at = () => typeof place === "function" ? place() : place
  const nodes = children(() => props.children)
  function placed() {
    for (const node of nodes.toArray()) {
      if (node instanceof Node) renderedAt(node, at)
    }
    return nodes()
  }
  place = createComponent(Portal, {
    get mount() { return props.mount },
    children: placed,
  })
  return place
}

// A sheet moves the search input to its header. Clear the destination when
// the header goes away, even if the popup itself stays mounted.
export function sheetTarget() {
  const [element, set] = createSignal(null, { ownedWrite: true })
  return { get element() { return element() }, ref: node => set(node), clear: () => set(null) }
}
export { Portal as SheetPortal } from "@solidjs/web"
