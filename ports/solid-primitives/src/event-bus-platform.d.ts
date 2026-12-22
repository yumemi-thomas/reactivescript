import type { Emit, Listen, Listener, EventBus, Emitter, GlobalEmitter, EmitterEmit, EmitterPayload, EventHub, EventHubChannel, EventHubPayloadMap, EventStack, EventStackPayload } from "./event-bus.js";

export class BusCore<T> extends Set<Listener<T>> { emit: Emit<T> }
export class Channels<M> extends Map<keyof M, BusCore<M[keyof M]>> {
  on<K extends keyof M>(name: K, fn: Listener<M[K]>): void;
  off<K extends keyof M>(name: K, fn: Listener<M[K]>): void;
  emit: EmitterEmit<M>;
}
type Payload = (name: PropertyKey, details: unknown) => { name: PropertyKey; details: unknown };
export function bus<T>(): EventBus<T>;
export function emitter<M>(): Emitter<M>;
export function globalEvents<M>(groups: Emitter<M>, all: EventBus<EmitterPayload<M>>, payload: Payload): GlobalEmitter<M>;
export function hub<M extends Record<string, EventHubChannel<any>>>(define: M | ((create: typeof bus) => M),
  all: EventBus<EmitterPayload<EventHubPayloadMap<M>>>, payload: Payload): EventHub<M>;
export function stack<E,V>(input: EventBus<E>, output: EventBus<EventStackPayload<V>>, limit: number,
  convert: ((event: E, items: V[]) => V) | undefined, rules: {
    append(items: V[], item: V, limit: number): V[];
    entry(event: V, stack: V[], remove: VoidFunction): EventStackPayload<V>;
    filterOut(items: V[], item: V): V[] & { removed: number };
  }): EventStack<E,V>;
export function single<T>(subscribe: Listen<T>, listener: Listener<T>): VoidFunction;
export function promise<T>(subscribe: Listen<T>): Promise<T>;
export function queued<T>(emit: Emit<T>): Emit<T>;
