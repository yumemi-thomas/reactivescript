export function body(): HTMLElement | undefined;
export function immediate(target: HTMLElement | undefined, cursor: string): VoidFunction;
export const apply: typeof immediate;
export function restoreAll(targets: HTMLElement[], cursor: string): VoidFunction;
export function bindPointer(target: HTMLElement, update: (next: boolean) => void): VoidFunction;
export function collect(): { elements: () => HTMLElement[]; attach: (node: HTMLElement) => VoidFunction };
