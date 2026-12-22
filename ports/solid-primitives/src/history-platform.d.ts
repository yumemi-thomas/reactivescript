type Capture = () => VoidFunction | false | undefined | null | void;
type Snapshot = (VoidFunction | undefined)[];
type History = { index: number; entries: Snapshot[] };
export function timeline(
  inputs: Capture | Capture[], initial: History,
  append: (state: History, next: Snapshot) => History,
  jump: (state: History, delta: number) => { index: number, calls: Snapshot },
): { read(): History, go(delta: number): void };
export function clientCommand(command: VoidFunction): VoidFunction;
