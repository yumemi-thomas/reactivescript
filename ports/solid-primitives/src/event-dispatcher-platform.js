import { isServer } from "@solidjs/web";

export function dispatcher(props, handlerName, init) {
  if (isServer) return () => true;
  return (name, detail, options) => {
    const handler = props[handlerName(name)];
    if (typeof handler !== "function") return true;
    const event = new CustomEvent(name, init(detail, options));
    handler(event);
    return !event.defaultPrevented;
  };
}
