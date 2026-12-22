// Keep native channel identity across independent owners and consuming apps.
import { getOwner, onCleanup, runWithOwner } from "solid-js";
import { isServer } from "@solidjs/web";

const channels = new Map();
const noop = () => {};

export function share(name, release, receive) {
  if (isServer) return { instance: {}, channelName: name, onMessage: noop, postMessage: noop, close: noop };
  let shared = channels.get(name);
  if (!shared) {
    const instance = new BroadcastChannel(name);
    shared = { instance, instanceCount: 0, onMessageCBList: [] };
    channels.set(name, shared);
  }

  const id = Symbol(name);
  const { instance } = shared;
  shared.instanceCount++;
  let closed = false;
  function onMessage(cb, options) {
    if (closed) return;
    shared.onMessageCBList.push({ id, cb });
    if (shared.onMessageCBList.length > 1) return;
    shared.options = options;
    shared.dispatch = event => runWithOwner(null, () => {
      for (const entry of shared.onMessageCBList.slice()) entry.cb(event);
    });
    instance.addEventListener("message", shared.dispatch, options);
  }
  function close() {
    if (closed) return;
    closed = true;
    Object.assign(shared, release(shared.instanceCount, shared.onMessageCBList, id));
    if (!shared.onMessageCBList.length && shared.dispatch) {
      instance.removeEventListener("message", shared.dispatch, shared.options);
      shared.dispatch = undefined;
    }
    if (!shared.instanceCount) {
      channels.delete(name);
      instance.close();
    }
  }

  if (receive) onMessage(receive);
  if (getOwner()) onCleanup(close);
  return { instance, channelName: instance.name ?? name, onMessage, postMessage: instance.postMessage.bind(instance), close };
}
