// Solid prop layering and native validation hooks from field.tsx and field-context.ts.
import {
  checkFieldOutside, fieldControlId, fieldOutsideAttrs, fieldOutsideState, madeLabel,
} from "@ui-sdk/core/renderer"
import { attrsOf, elementProps, partOptions } from "./host.js"
import { merge, omit, onSettled, untrack } from "solid-js"

export { fieldOutsideErrorShown } from "@ui-sdk/core/renderer"

export function outside(slot, user) {
  if (slot === "label" || slot === "control") {
    let element
    onSettled(() => { if (element) checkFieldOutside(element, slot) })
    const ref = node => { element = node }
    const current = untrack(() => user.ref)
    user = merge(user, { ref: current ? [current, ref] : ref })
  }
  return { part: null, attrs: fieldOutsideAttrs(slot), user, state: fieldOutsideState, present: true }
}

export const errorProps = user => merge(user, {
  get children() { return user.children ?? (state => state.message) },
})
export const nativeName = (user, name) => merge(omit(user, "name"), {
  get name() { return user.name ?? name() },
})

// Hand the field an already merged control. Its label can take precedence over
// a Core-generated label, while an explicit aria-labelledby always wins.
export function fieldUser(element, user) {
  return merge(omit(element, "id", "aria-labelledby"), {
    get "aria-labelledby"() {
      const label = element["aria-labelledby"]
      return madeLabel(label) ? undefined : label
    },
    get render() { return user().render },
  })
}
export function fieldAttrs(attrs, element) {
  const result = { role: element.role, ...attrs }
  result["data-slot"] = element["data-slot"]
  if (!result["aria-labelledby"] && element["aria-labelledby"]) {
    result["aria-labelledby"] = element["aria-labelledby"]
  }
  return result
}


// The caller supplies a Solid spread after the hook has already run. Keep
// that spread lazy so its getters live under the caller's own element.
export function controlBindings(scope, own, tick) {
  return props => {
    const field = untrack(scope)
    const id = untrack(() => (own ?? props).id)
    const user = fieldUser(props, () => props)
    const named = () => ({ id, describedBy: props["aria-describedby"], label: props["aria-label"] })
    const part = () => field.owner.instance.part("control", named())
    const attrs = () => {
      tick()
      partOptions(field.owner, part(), named())
      return fieldAttrs(attrsOf(part(), named(), user), props)
    }
    return elementProps(part, attrs, () => user, () => ({}))
  }
}

export const controlId = field => field ? fieldControlId(field.owner.instance.api.id) : undefined
