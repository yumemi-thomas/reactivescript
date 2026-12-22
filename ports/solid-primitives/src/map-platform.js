import { Cache } from "./trigger-platform.js";

const all = Symbol("iteration");

export function constructors(changes) {
  function observable(Base) {
    return class extends Base {
      #keys = new Cache(Base);
      #values = new Cache(Base);

      constructor(entries) {
        super();
        if (entries) for (const [key, value] of entries) super.set(key, value);
      }
      has(key) { this.#keys.track(key); return super.has(key); }
      get(key) { this.#values.track(key); return super.get(key); }
      #notify(key, delta) {
        if (delta.key) this.#keys.dirty(key);
        if (delta.value) this.#values.dirty(key);
        if (Base === Map) {
          if (delta.key) this.#keys.dirty(all);
          if (delta.entries) this.#values.dirty(all);
        }
      }
      set(key, value) {
        const delta = changes(super.has(key), super.get(key), value, false);
        super.set(key, value);
        this.#notify(key, delta);
        return this;
      }
      delete(key) {
        const previous = super.get(key);
        if (!super.delete(key)) return false;
        this.#notify(key, changes(true, previous, undefined, true));
        return true;
      }
    };
  }

  // The private symbol cannot collide with a user key. Reading it through
  // the base class tracks iteration in the same caches as named reads.
  class ReactiveMap extends observable(Map) {
    get size() { super.has(all); return super.size; }
    keys() { super.has(all); return super.keys(); }
    values() { super.get(all); return super.values(); }
    entries() { super.has(all); super.get(all); return super.entries(); }
    [Symbol.iterator]() { return this.entries(); }
    forEach(fn, self) { super.has(all); super.get(all); super.forEach(fn, self); }
    clear() {
      for (const key of super.keys()) super.delete(key);
    }
  }
  return { strong: ReactiveMap, weak: observable(WeakMap) };
}

export function callable(Ctor, entries) {
  const map = new Ctor(entries);
  return new Proxy(() => [...map], {
    get(_, key) {
      const value = map[key];
      return typeof value === "function" ? value.bind(map) : value;
    },
  });
}
export const weak = (Ctor, entries) => new Ctor(entries);
