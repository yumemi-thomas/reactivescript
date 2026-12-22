import { createSignal, getOwner, onCleanup, onSettled, runWithOwner } from "solid-js";
import { sharedConfig } from "solid-js/internal";
import { isServer } from "@solidjs/web";
import { share } from "./singleton-owner.js";

// The browser's network: the server answers online, with no connection details.
const online = () => isServer || navigator.onLine;
const connection = () => isServer ? undefined : navigator.connection;
export function listen(full, callback) {
  if (isServer) return () => {};
  const fn = event => runWithOwner(null, () => callback(event));
  const conn = full ? connection() : undefined;
  window.addEventListener("online", fn);
  window.addEventListener("offline", fn);
  conn?.addEventListener("change", fn);
  const release = () => {
    window.removeEventListener("online", fn);
    window.removeEventListener("offline", fn);
    conn?.removeEventListener("change", fn);
  };
  if (getOwner()) onCleanup(release);
  return release;
}
// While the page hydrates, each reading starts from the server's answer (online, no connection details), so the text
// the server sent is the text the browser computes (10 SV-7c); the browser is read once the page settles. onSettled
// takes a hydration id on both sides, so the server takes it too (its callback never runs there), and the callback's
// body is a block: a returned value is a cleanup to Solid. A fresh mount reads at once.
// Read when the network changes, never before.
export const changes = (map, notify) => listen(true, () => notify(map(online(), connection())));
function connected(status) {
  const hydrating = !isServer && sharedConfig.hydrating;
  if (isServer) {
    onSettled(() => {});
    return online;
  }
  const [read, set] = createSignal(hydrating || online(), { ownedWrite: true });
  if (hydrating) onSettled(() => { set(online()); });
  listen(false, event => set(status(event)));
  return read;
}
function observe(map) {
  const hydrating = isServer || sharedConfig.hydrating;
  const current = () => isServer ? map(true, undefined) : map(online(), connection());
  const initial = hydrating ? map(true, undefined) : current();
  const result = {}, setters = {};
  for (const [key, value] of Object.entries(initial)) {
    if (isServer) result[key] = () => value;
    else [result[key], setters[key]] = createSignal(value, { ownedWrite: true });
  }
  const update = () => {
    for (const [key, value] of Object.entries(current())) setters[key](value);
  };
  if (hydrating) onSettled(() => { if (!isServer) update(); });
  listen(true, update);
  return result;
}
const sharedStatus = share(connected, true);
const sharedNetwork = share(observe);
const reuse = shared => shared && !isServer && !sharedConfig.hydrating;
export const status = (shared, read) => reuse(shared) ? sharedStatus(read) : connected(read);
export const network = (shared, read) => reuse(shared) ? sharedNetwork(read) : observe(read);
