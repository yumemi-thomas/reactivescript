import { createSignal, getObserver, onCleanup } from "solid-js";
import { isServer } from "@solidjs/web";

const noop = () => {};
const defaults = { equals: false, ownedWrite: true };
export const pair = options => isServer ? [noop, noop] : createSignal(undefined, options);

// Map entries are live only while a tracked computation subscribes. Deferring
// eviction lets that computation subscribe again when it runs in the same turn.
export class Cache {
  #entries;
  #settings;
  constructor(Entries = Map, settings = defaults) {
    this.#entries = new Entries();
    this.#settings = settings;
  }
  track(key) {
    if (isServer || !getObserver()) return;
    let entry = this.#entries.get(key);
    if (!entry) {
      const [read, write] = pair(this.#settings);
      entry = { read, write, refs: 0 };
      this.#entries.set(key, entry);
    }
    entry.refs++;
    onCleanup(() => {
      if (--entry.refs !== 0) return;
      queueMicrotask(() => {
        if (!entry.refs && this.#entries.get(key) === entry) this.#entries.delete(key);
      });
    });
    entry.read();
  }
  dirty(key) { this.#entries.get(key)?.write(); }
  dirtyAll() {
    if (!isServer) for (const entry of this.#entries.values()) entry.write();
  }
}
export function cache(Entries, settings) {
  const store = new Cache(Entries, settings);
  return [key => store.track(key), key => store.dirty(key), () => store.dirtyAll()];
}
