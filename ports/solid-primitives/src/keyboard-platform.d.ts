export type Key = string;
export type KeyState = { held: string[]; records: { id: string; key: string }[] };
export type Target = { tag: string; inputType: string; editable: boolean };
export type Maybe<T> = T | (() => T);
export type Toggle = Maybe<boolean | undefined>;
export type Scope = Maybe<EventTarget | undefined>;
export type KeyHandler = (e: KeyboardEvent) => void;
export type Movement = (state: KeyState, event: KeyboardEvent | null, registry: boolean) => KeyState;
export function rawKey(e: KeyboardEvent): string;
export function target(e: KeyboardEvent): Target;
export function flag(value?: Toggle): boolean | undefined;
export function ownDocument(accessor?: () => Document | undefined): Document | undefined;
export function bindDown(doc: Document, handler: KeyHandler): VoidFunction;
export function intercept(enabled: boolean, handler: KeyHandler): void;
export function prevent(e: KeyboardEvent): void;
export function eventStream(): () => KeyboardEvent | null;
export function keyStream(state: KeyState, advance: Movement): () => string[];
export function singleStream(state: KeyState, advance: Movement, select: (previous: string[], list: string[]) => string | null): () => string | null;
export function sequenceStream(state: KeyState, advance: Movement, append: (previous: string[][], list: string[]) => string[][]): () => string[][];

export type Ordered = { keys: KeyState; sequence: string[][]; blocked: boolean };
export type Decision = { state: Ordered; prevent: boolean; fire: boolean };
export type Definition = {
  keys: string | string[]; handler: KeyHandler; enabled?: Toggle;
  requireReset?: boolean; preventDefault?: boolean; ignoreInputs?: boolean;
};
export type Input = Definition[] | Record<string, KeyHandler | Omit<Definition, "keys">>;
export type Entry = { keys: string[]; def: Definition; fired: boolean };
export type Registry = { register(definition: Definition): VoidFunction; clear(): void };
type Normalize = (keys: string[] | string) => string[];
type Winner = (state: KeyState, e: KeyboardEvent, entries: Entry[]) => Entry | undefined;
export function stringKeys(keys: string[] | string): keys is string;
export function ordered(
  listen: boolean,
  initial: Ordered,
  step: (state: Ordered, event: KeyboardEvent | null) => Decision,
  callback: KeyHandler,
): void;
export function registry(
  scope: EventTarget | undefined, initial: KeyState, normalize: Normalize,
  advance: Movement, choose: Winner,
): Registry;
export function bindings(input: Maybe<Input>, scope?: Scope): { defs: Definition[]; scope: EventTarget | undefined };
export function bindMany(
  defs: Definition[], scope: EventTarget | undefined, initial: KeyState, normalize: Normalize,
  advance: Movement, choose: Winner,
): VoidFunction;
