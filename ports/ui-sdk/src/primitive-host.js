// Bridge dynamically named Core slots and Solid tags to the compiled RX hooks.
// Adapted from packages/solid/src/use-primitive.tsx.
import { schemaOf } from "@ui-sdk/core/renderer"
import { dynamic } from "@solidjs/web"
import {
  createComponent, createContext, createMemo, createUniqueId, getOwner, merge,
  omit, runWithOwner, Show, useContext,
} from "solid-js"
import { childrenView, elementProps } from "./host.js"

const scopes = new WeakMap()
function scopeOf(primitive) {
  let scope = scopes.get(primitive)
  if (!scope) {
    scope = createContext(null)
    scopes.set(primitive, scope)
  }
  return scope
}

function pick(props, schema) {
  const result = {}
  for (const key in schema) {
    const value = props[key]
    if (value !== undefined) result[key] = value
  }
  return result
}

const empty = () => ({})
const pascal = slot => slot.replace(/(^|-)(\w)/g, (_, dash, first) => first.toUpperCase())
const kind = spec => typeof spec === "string" ? spec : spec.kind

export function bind(makeRoot, makePart) {
  function usePrimitive(primitive, options) {
    const owner = makeRoot(primitive, options)()
    const { instance } = owner
    function observe(name, named = empty, props = {}) {
      return makePart(() => owner, name, named, () => props)()
    }
    const lifetime = getOwner()
    const views = new WeakMap()
    return {
      primitive, instance, observe,
      get api() { return instance.api },
      get state() { return instance.get() },
      present(name, named = empty) {
        // A presence read may itself be inside a memo. Its dependencies
        // include only the answer, even when other slot state changes.
        const reader = getOwner()
        if (!reader) return observe(name, named).present
        let slots = views.get(reader)
        if (!slots) views.set(reader, slots = new Map())
        let slot = slots.get(name)
        if (!slot) {
          slot = runWithOwner(lifetime, () => observe(name, named))
          slots.set(name, slot)
        }
        return slot.present
      },
      slot(name, named, props) {
        return attributes(observe(name, named, props))
      },
    }
  }

  function attributes(slot) {
    return elementProps(() => slot.part, () => slot.attrs, () => slot.user, () => slot.state)
  }

  function usePart(handle, name, named = empty, props = {}, tag = "div") {
    const primitive = typeof handle === "function" ? handle : handle.primitive
    const context = scopeOf(primitive)
    const outer = useContext(context)
    const owner = typeof handle === "function" ? outer?.handle : handle
    if (!owner) throw new Error("The " + name + " part needs its primitive's root.")
    const slot = owner.observe(name, named, props)
    const around = outer?.handle === owner ? outer.around : {}
    const value = { handle: owner, around: { ...around, [name]: named } }
    function element() {
      const attrs = attributes(slot)
      if (slot.user.render) return slot.user.render(attrs, slot.state)
      return createComponent(dynamic(() => tag), merge(attrs, {
        get children() { return childrenView(slot.user.children, slot.state) },
      }))
    }
    return createComponent(context, {
      value,
      get children() {
        return createComponent(Show, {
          get when() { return slot.present },
          get children() { return element() },
        })
      },
    })
  }

  function createParts(primitive, tags) {
    const schema = schemaOf(primitive)
    const context = scopeOf(primitive)
    const root = schema.slots.root ?? {}
    const parts = {
      Root(props) {
        const handle = usePrimitive(primitive, () => pick(props, schema.options))
        if (!tags.root) return createComponent(context, {
          value: { handle, around: {} },
          get children() { return props.children },
        })
        const user = omit(props, key => key in root || key in schema.options)
        return usePart(handle, "root", () => pick(props, root), user, tags.root)
      },
    }
    for (const [name, tag] of Object.entries(tags)) {
      if (name === "root") continue
      const fields = schema.slots[name] ?? {}
      parts[pascal(name)] = props => {
        const scope = useContext(context)
        if (!scope) throw new Error(name + " needs its primitive's root.")
        const generated = {}
        for (const [key, spec] of Object.entries(fields)) {
          if (kind(spec) === "id") generated[key] = createUniqueId()
        }
        const named = createMemo(() => {
          const values = pick(props, fields)
          for (const [key, spec] of Object.entries(fields)) {
            if (key in generated) values[key] ??= generated[key]
            if (spec.from && values[key] === undefined) {
              const [slot, prop = key] = spec.from.split(".")
              if (spec.required && !scope.around[slot]) throw new Error(name + " needs a " + slot + " ancestor.")
              values[key] = scope.around[slot]?.()[prop]
            }
            if (kind(spec) === "key") values.id = scope.handle.api.internal.keyOf(values[key])
          }
          return values
        })
        const user = omit(props, key => key !== "id" && key in fields)
        return usePart(scope.handle, name, named, user, tag)
      }
    }
    return parts
  }
  return { usePrimitive, usePart, createParts }
}
