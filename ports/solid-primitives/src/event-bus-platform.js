import { createEffect, createSignal, getOwner, onCleanup, runWithOwner } from "solid-js";

function cleanup(fn) {
  if (getOwner()) onCleanup(fn);
  return fn;
}
export class BusCore extends Set {
  emit(value) { for (const listener of this) listener(value); }
}
export class Channels extends Map {
  on(name, listener) {
    if (!this.has(name)) this.set(name, new BusCore());
    this.get(name).add(listener);
  }
  off(name, listener) {
    const group = this.get(name);
    if (group?.delete(listener) && !group.size) this.delete(name);
  }
  emit(name, value) { this.get(name)?.emit(value); }
}

export function bus() {
  const listeners = new BusCore();
  return {
    emit: listeners.emit.bind(listeners),
    clear: cleanup(() => listeners.clear()),
    listen(fn) {
      listeners.add(fn);
      return cleanup(() => listeners.delete(fn));
    },
  };
}
export function emitter() {
  const groups = new Channels();
  return {
    emit: groups.emit.bind(groups),
    clear: cleanup(() => groups.clear()),
    on(name, fn) {
      groups.on(name, fn);
      return cleanup(() => groups.off(name, fn));
    },
  };
}
export function globalEvents(channels, all, payload) {
  return {
    ...channels, listen: all.listen,
    emit(name, details) {
      all.emit(payload(name, details));
      channels.emit(name, details);
    },
  };
}
export function hub(define, all, payload) {
  const channels = typeof define === "function" ? define(bus) : define;
  const value = {};
  for (const [name, channel] of Object.entries(channels)) {
    if (channel.value) Object.defineProperty(value, name, { enumerable: true, get: channel.value });
    channel.listen(data => all.emit(payload(name, data)));
  }
  return {
    ...channels, value, listen: all.listen,
    on: (name, fn) => channels[name].listen(fn),
    emit: (name, data) => channels[name].emit(data),
  };
}
export function stack(input, output, limit, convert, { append, entry, filterOut }) {
  const [value, setValue] = createSignal([], { ownedWrite: true });
  const remove = item => !!setValue(items => filterOut(items, item)).removed;
  input.listen(event => {
    const item = convert ? convert(event, value()) : event;
    const items = setValue(prev => append(prev, item, limit));
    output.emit(entry(item, items, () => remove(item)));
  });
  return { ...output, emit: input.emit, value, setValue, remove };
}
export function single(subscribe, listener) {
  const release = subscribe(data => { release(); listener(data); });
  return release;
}
export const promise = subscribe => new Promise(resolve => single(subscribe, resolve));
export function queued(emit) {
  const owner = getOwner();
  const [version, trigger] = createSignal(0);
  const queue = [];
  createEffect(version, () => {
    if (queue.length) {
      const batch = queue.splice(0);
      runWithOwner(owner, () => batch.forEach(emit));
    }
  });
  return data => { trigger(n => n + 1); queue.push(data); };
}
