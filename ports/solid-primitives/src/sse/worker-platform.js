export function endpoint() {
  const handle = new EventTarget();
  let readyState = 0;
  Object.defineProperty(handle, "readyState", { get: () => readyState });
  return {
    id: Math.random().toString(36).slice(2, 11),
    handle,
    bind(close) { handle.close = close; },
    state(value) { readyState = value; },
    emit(type, data) {
      const event = data === undefined ? new Event(type) : new MessageEvent(type, { data });
      handle.dispatchEvent(event);
      return event;
    },
  };
}
export const keys = obj => Object.keys(obj);
