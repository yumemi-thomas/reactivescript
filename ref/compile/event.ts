// Keep the DOM object, including its value as of the eventual read. Don't
// clone the event, change its receiver, or snapshot fields on ordinary data.
// An event of another window (an iframe's) is not an `instanceof` this one's Event; it still says what it is.
export function isEvent(value: unknown): value is Event {
  return typeof value === "object" && value !== null && /Event\]$/.test(Object.prototype.toString.call(value));
}
export function eventTarget(value: unknown) {
  if (isEvent(value)) {
    const target = value.currentTarget;
    return () => target;
  }
  return () => (value as { currentTarget?: unknown } | null)?.currentTarget;
}
