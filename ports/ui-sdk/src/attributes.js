// Dynamic primitive identities need one Solid context per Core primitive.
// Adapted from packages/solid/src/part-attributes.tsx.
import { isServer } from "@solidjs/web"
import { NotReadyError, createComponent, createContext, createMemo, merge, omit, untrack, useContext } from "solid-js"

const contexts = new WeakMap()
export function attributesFor(primitive) {
  const context = contexts.get(primitive)
  return context && useContext(context)
}
export function Attributes(props) {
  const primitive = untrack(() => props.primitive)
  let context = contexts.get(primitive)
  if (!context) {
    context = createContext(null)
    contexts.set(primitive, context)
  }
  const result = createComponent(context, {
    value: (name, user) => props.attributes(name, user),
    get children() { return props.children },
  })
  // Resolve the provider in sibling order so a toolbar's first item
  // claims its tab stop before later controls render on the server.
  if (!isServer || typeof result !== "function") return result
  try { return result() } catch (error) {
    if (error instanceof NotReadyError) return result
    throw error
  }
}

export function themed(owner, name, user) {
  const apply = attributesFor(owner.primitive) ?? owner.attributes
  if (!apply) return null
  const rest = omit(merge(user), "children")
  const attributes = createMemo(() => {
    const callbacks = ["class", "style"].filter(key => typeof rest[key] === "function")
    if (!callbacks.length) return apply(name, rest)
    const resolved = state => apply(name, merge(rest, Object.fromEntries(
      callbacks.map(key => [key, state === undefined ? undefined : rest[key](state)])
    )))
    const result = { ...resolved(undefined) }
    for (const key of callbacks) result[key] = state => resolved(state)[key]
    return result
  })
  return merge({
    get ref() { return user().ref },
    get render() { return user().render },
  }, attributes, { get children() { return user().children } })
}
