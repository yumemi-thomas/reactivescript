import { createMemo, createSignal, createStore, onCleanup, runWithOwner } from "solid-js";
import { eventIterator } from "./event-iterator.js";

export const infinite = Infinity;
export const attach = socket => onCleanup(() => socket.close());

export function buffered(url, protocols, queue, ready) {
  const socket = new WebSocket(url, protocols);
  const send = socket.send.bind(socket);
  socket.send = value => {
    if (ready(socket.readyState)) send(value);
    else queue.push(value);
  };
  socket.addEventListener("open", () => {
    while (queue.length) send(queue.shift());
  });
  return socket;
}

// Swap only the transport. Keep the same queue, methods and registrations.
// An intentional close also cancels any retry scheduled by a lost connection.
export function connect(url, protocols, options) {
  const queue = [], subscriptions = [];
  let retries = options.retries, socket, pending;
  const closed = () => {
    if (retries-- > 0) pending = setTimeout(reconnect, options.delay);
  };
  function reconnect() {
    clearTimeout(pending);
    if (socket) {
      socket.removeEventListener("close", closed);
      for (const args of subscriptions) socket.removeEventListener(...args);
      if (socket.readyState < 2) socket.close();
    }
    socket = buffered(url, protocols, queue, options.ready);
    socket.addEventListener("close", closed);
    for (const args of subscriptions) socket.addEventListener(...args);
  }
  const controls = {
    reconnect,
    close(...args) {
      retries = 0;
      clearTimeout(pending);
      socket.close(...args);
    },
    addEventListener(...args) {
      subscriptions.push(args);
      socket.addEventListener(...args);
    },
    removeEventListener(...args) {
      for (let i = subscriptions.length - 1; i >= 0; i--) {
        const [type, fn] = subscriptions[i];
        if (type === args[0] && fn === args[1]) subscriptions.splice(i, 1);
      }
      socket.removeEventListener(...args);
    },
    send(value) {
      controls.send.before?.();
      socket.send(value);
    },
  };
  reconnect();
  return new Proxy(controls, {
    get(target, key) {
      if (key in target) return target[key];
      const value = socket[key];
      return typeof value === "function" ? value.bind(socket) : value;
    },
    set(target, key, value) {
      if (key in target) target[key] = value;
      else socket[key] = value;
      return true;
    },
  });
}

export function heartbeat(socket, message, plan) {
  let timeout;
  const schedule = event => {
    clearTimeout(timeout);
    const task = plan(event);
    if (task) timeout = setTimeout(() => {
      if (task.next === "reconnect") socket.reconnect();
      else if (task.next === "ping") socket.send(message);
      else schedule(task.next);
    }, task.after);
  };
  socket.send.before = () => schedule("send");
  for (const type of ["open", "close", "message"]) socket.addEventListener(type, () => schedule(type));
  return socket;
}

export function observe(socket, states) {
  const [state, write] = createSignal(socket.readyState, { ownedWrite: true });
  const original = socket.close;
  const close = (...args) => {
    original.call(socket, ...args);
    write(states.closing);
  };
  const opened = () => write(states.open);
  const closed = () => write(states.closed);
  socket.close = close;
  socket.addEventListener("open", opened);
  socket.addEventListener("close", closed);
  onCleanup(() => {
    socket.removeEventListener("open", opened);
    socket.removeEventListener("close", closed);
    if (socket.close === close) socket.close = original;
  });
  return state;
}
function listen(socket, callback) {
  const receive = event => runWithOwner(null, () => callback(event.data));
  socket.addEventListener("message", receive);
  return () => socket.removeEventListener("message", receive);
}
export function incoming(socket) {
  const [read, write] = createSignal(undefined, { ownedWrite: true });
  onCleanup(listen(socket, value => write(() => value)));
  return read;
}
export const messages = socket => eventIterator(callback => listen(socket, callback));
export function data(stream, transform) {
  return createMemo(async function* () {
    for await (const message of stream) yield transform(message);
  });
}
export function patch(socket, initial, apply) {
  const pair = createStore(initial);
  onCleanup(listen(socket, value => pair[1](draft => { apply(draft, value); })));
  return pair;
}
