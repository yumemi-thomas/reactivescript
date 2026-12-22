type Options = boolean | AddEventListenerOptions;
type Listener = (event: any) => void;
type Row = [string, Listener];
export function list<T>(input: T | readonly T[] | (() => T | readonly T[])): T[];
export function entries(input: object): Row[];
export function host(kind: string): EventTarget | undefined;
export function immediate(target: EventTarget, name: string, callback: Listener, options?: Options): VoidFunction;
export function grouped(target: EventTarget | undefined, props: Row[]): void;
export function subscribe(target: unknown, compute: (name: string) => [EventTarget, string][], handlers: Row[], options?: Options): void;
export function directive<T>(input: T, props?: () => unknown): T extends EventTarget ? void : (node: EventTarget) => void;
export function stack<T>(target: EventTarget, resolve: (options?: Options) => Options | undefined):
  [<N extends keyof T>(type: N, handler: (event: T[N]) => void, options?: Options) => VoidFunction, VoidFunction];
