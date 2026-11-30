// The page's own objects stay JavaScript's
export const win = () => window

// A MOCK of the platform's notifications, installed when this module loads (the harness has no step that grants the
// permission, and headless Chromium denies it): a permission that starts at "prompt" and that requestPermission()
// grants, and a Notification that shows nothing but fires `close` as the real one does.
const status = new EventTarget()
status.state = "prompt"
const realQuery = navigator.permissions.query.bind(navigator.permissions)
navigator.permissions.query = (d) => (d && d.name === "notifications" ? Promise.resolve(status) : realQuery(d))
class MockNotification extends EventTarget {
  static get permission() { return status.state === "prompt" ? "default" : status.state }
  static requestPermission() {
    return new Promise((res) => setTimeout(() => {
      status.state = "granted"
      status.dispatchEvent(new Event("change"))
      res("granted")
    }, 50))
  }
  constructor(title, options) {
    super()
    this.title = title
    this.body = options?.body ?? ""
    window.__notifications = [...(window.__notifications ?? []), title + ": " + this.body]
  }
  close() { this.dispatchEvent(new Event("close")) }
}
window.Notification = MockNotification
