type ElementGetter = () => HTMLElement | undefined;
export type Scope = {
  active: ElementGetter; items(): HTMLElement[];
  setActive(item: HTMLElement, focus?: boolean): boolean;
  focus: ElementGetter; focusNext: ElementGetter; focusPrevious: ElementGetter;
  focusFirst: ElementGetter; focusLast: ElementGetter; refresh(): void; dispose(): void;
};
type Disabled = (el: HTMLElement) => boolean;
type Logic = {
  allowed(el: HTMLElement, skip: boolean): boolean;
  command(event: KeyboardEvent, orientation: string | undefined, direction: string): string | undefined;
  elect(known: HTMLElement[], active: HTMLElement | undefined, index: number,
        enabled: Disabled, initial?: (items: HTMLElement[]) => HTMLElement | undefined): HTMLElement | undefined;
  step(items: HTMLElement[], from: HTMLElement | undefined, direction: string, loop: boolean): HTMLElement | undefined;
};
export function direct(root: HTMLElement, selector: string, options: object, logic: Logic): Scope;
export function controller(options: object, logic: Logic): {
  api: Omit<Scope, "dispose">;
  mount(root: HTMLElement | undefined | null, selector: string): VoidFunction | undefined;
};
