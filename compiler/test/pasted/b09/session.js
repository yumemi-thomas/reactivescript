// sessionStorage is the platform's: the wizard's step and what was entered, kept for a reload
const KEY = "wizard"
const empty = () => ({ step: 1, account: { email: "", username: "" }, profile: { name: "", city: "" } })
export const loadWizard = () => {
  try { return { ...empty(), ...JSON.parse(sessionStorage.getItem(KEY) ?? "{}") } } catch { return empty() }
}
export const saveWizard = (w) => { sessionStorage.setItem(KEY, JSON.stringify(w)) }
export const clearWizard = () => { sessionStorage.removeItem(KEY) }
