export type Enter = (options?: FullscreenOptions) => Promise<void>;
export type Exit = () => Promise<void>;
type Active = (element: HTMLElement | undefined) => boolean;
export function bind(element: HTMLElement, choose: (override?: FullscreenOptions) => FullscreenOptions | undefined): [Enter, Exit];
export function observe(target: HTMLElement | (() => HTMLElement | undefined), options: FullscreenOptions | undefined,
  exitOnCleanup: boolean, active: Active, choose: (defaults?: FullscreenOptions, override?: FullscreenOptions) => FullscreenOptions | undefined):
  { enter: Enter; exit: Exit; isActive: () => boolean };
export function directive(options: FullscreenOptions | undefined, active: Active): (element: HTMLElement) => void;
