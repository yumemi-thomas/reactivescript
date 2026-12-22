import { Cache } from "./trigger-platform.js";

const all = Symbol("all");
export class ReactiveCollection extends Set {
  #signals = new Cache();
  constructor(values) {
    super();
    if (values) for (const item of values) super.add(item);
  }
  get size() { this.#signals.track(all); return super.size; }
  has(item) { this.#signals.track(item); return super.has(item); }
  [Symbol.iterator]() { return this.values(); }
  keys() { return this.values(); }
  values() { this.#signals.track(all); return super.values(); }
  entries() { this.#signals.track(all); return super.entries(); }
  forEach(callback, receiver) {
    this.#signals.track(all);
    super.forEach(callback, receiver);
  }
  add(item) {
    if (super.has(item)) return this;
    super.add(item);
    this.#signals.dirty(item);
    this.#signals.dirty(all);
    return this;
  }
  delete(item) {
    if (!super.delete(item)) return false;
    this.#signals.dirty(item);
    this.#signals.dirty(all);
    return true;
  }
  clear() {
    if (!super.size) return;
    for (const item of super.values()) this.#signals.dirty(item);
    super.clear();
    this.#signals.dirty(all);
  }
}

export class ReactiveWeakCollection extends WeakSet {
  #signals = new Cache(WeakMap);
  constructor(values) {
    super();
    if (values) for (const item of values) super.add(item);
  }
  has(item) { this.#signals.track(item); return super.has(item); }
  add(item) {
    if (!super.has(item)) {
      super.add(item);
      this.#signals.dirty(item);
    }
    return this;
  }
  delete(item) {
    if (!super.delete(item)) return false;
    this.#signals.dirty(item);
    return true;
  }
}

export const list = set => [...set];
export const normal = items => new Set(items);
export const weakCollection = items => new ReactiveWeakCollection(items);
export function signalCollection(items) {
  const set = new ReactiveCollection(items);
  const read = () => [...set];
  const wrapper = new Proxy(read, {
    get(target, key) {
      if (!(key in set)) return target[key];
      if (key === "add") return item => { set.add(item); return wrapper; };
      const value = set[key];
      return typeof value === "function" ? value.bind(set) : value;
    },
  });
  return wrapper;
}
