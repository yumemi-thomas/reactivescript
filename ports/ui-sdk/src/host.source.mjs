import { toggle } from "@ui-sdk/core/toggle"

export function listen() {
  const instance = toggle({ id: "probe" })
  return {
    input: instance.part("root", {}),
    emit() {
      instance.api.toggle()
      return false // Core reports a non-live update for this part.
    },
    destroy: () => instance.destroy(),
  }
}
