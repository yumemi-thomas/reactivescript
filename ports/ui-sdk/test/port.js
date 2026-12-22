import factory from "@rx-ports/ui-sdk"
import { components, createApp } from "@reactivescript/runtime"
import { untrack } from "solid-js"

export function parts() {
  const app = createApp({ root: null, request: new Request("http://localhost/") })
  const exports = app.module(factory, factory)
  return {
    __proto__: components(factory, app),
    get createParts() { return untrack(exports.createParts) },
    get confirm() { return untrack(exports.confirm) },
    createConfirm: options => untrack(exports.createConfirm(options)),
    useFieldControl: own => untrack(exports.useFieldControl(own)),
  }
}
