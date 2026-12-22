import { createSignal, getOwner, onCleanup, onSettled, runWithOwner } from "solid-js";
import { sharedConfig } from "solid-js/internal";
import { isServer } from "@solidjs/web";
import { share } from "./singleton-owner.js";
import { fields } from "./fields.js";

export const pairs = Object.entries;
export const record = Object.fromEntries;
export const width = x => Number.parseInt(x, 10);
const lastKey = points => Object.keys(points).at(-1);

const resolve = query => typeof query === "string" ? window.matchMedia?.(query) : query;
export function listen(query, change) {
  if (isServer) return () => {};
  const list = resolve(query);
  if (!list) return () => {};
  const handler = event => runWithOwner(null, () => change(event));
  list.addEventListener("change", handler);
  const remove = () => list.removeEventListener("change", handler);
  if (getOwner()) onCleanup(remove);
  return remove;
}

function single(query, initial) {
  const list = !isServer && resolve(query);
  const hydrating = !isServer && sharedConfig.hydrating;
  const [read, write] = createSignal(!list || hydrating ? initial : list.matches);
  if (isServer || hydrating) onSettled(() => { if (list) write(list.matches); });
  if (list) listen(list, () => write(list.matches));
  return read;
}

const prefersDark = share(single, false);
export function match(query, initial, shared) {
  // The server answers through `single`, which takes the hydration id of the onSettled a hydrating browser makes; the
  // shared reading (a detached owner) is for the browser outside hydration only.
  return shared && !isServer && !sharedConfig.hydrating ? prefersDark(query, initial) : single(query, initial);
}

// Use the same public shape on both sides. Hydration starts with the
// server's values before publishing live measurements via onSettled.
export function matchAll(points, queries, defaults, watch, select) {
  const available = !isServer && !!window.matchMedia;
  const lists = queries.map(({ token, query }) => [token, available ? resolve(query) : null]);
  const read = server => record(lists.map(([token, list]) =>
    [token, server || !list ? defaults?.[token] ?? false : list.matches]));
  const hydrating = isServer || sharedConfig.hydrating;
  const state = fields(read(hydrating));
  // While hydrating, the key is the server's too (matching unavailable: its fallback), so the text the server sent is
  // the text the browser computes (10 SV-7c); it follows the browser once the readings land.
  const [live, setLive] = createSignal(!hydrating);
  if (hydrating) onSettled(() => { if (!isServer) { setLive(true); state.set(read(false)); } });
  if (available && watch) {
    for (const [token, list] of lists) listen(list, event => state.update(token, event.matches));
  }
  return Object.defineProperty(state.value, "key", {
    enumerable: false, get: () => select(state.value, available && live(), lastKey(points)),
  });
}
