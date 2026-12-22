export function install(open, format) {
  function attach(port) {
    const connections = new Map();
    const send = (value) => port.postMessage(value);
    port.addEventListener("message", ({ data }) => {
      const { type, id, url, withCredentials, events = [] } = data;
      if (type === "disconnect" || type === "connect") {
        connections.get(id)?.();
        connections.delete(id);
      }
      if (type !== "connect") return;
      const receive = (name) => (event) => send(format.message(id, event.data, name));
      const [, close] = open(url, {
        withCredentials,
        onOpen: () => send(format.opened(id)),
        onMessage: receive("message"),
        onError: (event) => send(format.failed(id, event.target.readyState)),
        events: Object.fromEntries(events.map((name) => [name, receive(name)])),
      });
      connections.set(id, close);
    });
  }
  attach(self);
  self.addEventListener("connect", (event) => {
    const port = event.ports[0];
    if (port) {
      attach(port);
      port.start();
    }
  });
}
