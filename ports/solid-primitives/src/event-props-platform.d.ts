type EventSignal = [() => Event | undefined, (event: Event) => void];
export function signals(names: string[]): EventSignal[];
export function bindEvent<T>(pair: T, name: string, prop: string, signal: EventSignal): T;
