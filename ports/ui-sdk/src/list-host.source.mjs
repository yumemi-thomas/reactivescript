import { tokenInput } from "@ui-sdk/core/token-input"

export function tokenHosts() {
  const instance = tokenInput({ id: "probe" })
  let disabled = false
  return {
    input: { instance },
    current: () => [],
    emit() {
      disabled = !disabled
      instance.setOptions({ id: "probe", disabled })
      return [] // No portal hosts are mounted in this scenario.
    },
    destroy: () => instance.destroy(),
  }
}
