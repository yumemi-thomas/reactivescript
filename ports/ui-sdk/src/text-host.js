// Native form properties and composition events, adapted from text-control.tsx.
import { isServer } from "@solidjs/web"
import { childrenView } from "./host.js"
import { merge, omit, untrack } from "solid-js"

export const isSet = value => value != null && value !== false

export function textProps(user, name, value, defaultValue) {
  return merge(user, {
    get name() { return user.name ?? name() },
  }, () => {
    if (isServer) return { value: value() ?? defaultValue() }
    return value() === undefined ? { defaultValue: defaultValue() } : { value: value() }
  })
}

// A rejected edit may leave the old signal unchanged. Restore it on the control
// itself, even when the event came from a clear button or an external controller.
export function keepControlled(value, notify) {
  let owner
  function change(next, details) {
    untrack(notify)?.(next, details)
    if (details.canceled || details.event?.isComposing) return
    queueMicrotask(() => {
      const control = owner?.instance.api.internal.control()
      const kept = untrack(value)
      if (control && kept !== undefined && control.value !== kept) control.value = kept
    })
  }
  return {
    change,
    attach(current) {
      owner = current
      return () => { owner = undefined }
    },
  }
}

// OTP names and validation describe the input, not the surrounding div.
const otpNames = [
  "id", "autofocus", "aria-label", "aria-labelledby", "aria-describedby", "aria-invalid",
  "aria-busy", "aria-required", "aria-errormessage", "aria-details",
]
const thumbNames = ["aria-label", "aria-labelledby", "aria-describedby"]
export const splitNames = (user, otp) => {
  const keys = otp ? otpNames : thumbNames
  return {
    root: omit(user, ...keys),
    input: omit(user, key => !keys.includes(key)),
  }
}

// The server sends the value as an attribute. Core owns the input's live
// value on the client. A format change may update a number's reset value.
export function startingText(slot, fixed) {
  if (isServer) return slot
  const initial = fixed ? untrack(() => slot.attrs.value) : undefined
  return merge(slot, {
    get attrs() {
      const { value, ...rest } = slot.attrs
      return { ...rest, defaultValue: fixed ? initial : value }
    },
  })
}

// Pass the appended input through custom renders too. A child callback may
// rerun on every keystroke. The actual input must retain its identity.
export function withInput(slot, body) {
  const user = merge(untrack(() => slot.user), {
    get children() {
      const content = body.content
      const after = body.children
      return state => [childrenView(content, state), after]
    },
  })
  return merge(slot, { user })
}
export const rangeValue = value => Array.isArray(value) && value.length > 1
