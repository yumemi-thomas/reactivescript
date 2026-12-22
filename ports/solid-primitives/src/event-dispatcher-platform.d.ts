import type { Dispatcher, DispatcherOptions } from "./event-dispatcher.js";
export function dispatcher<P>(props: P, handlerName: (name: string) => string,
  init: (detail: unknown, options?: DispatcherOptions) => CustomEventInit): Dispatcher<P>;
