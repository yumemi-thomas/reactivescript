export type Selection = [start: number, end: number];
export type InputMaskFn = (value: string, selection: Selection) => [value: string, selection: Selection];
export type InputMaskArray = (string | RegExp)[];
export type ReplaceArgs = [substring: string, ...args: any[]];
export type InputMaskRegex = [regex: RegExp, replacer: (...args: ReplaceArgs) => string];
export type InputMask = InputMaskFn | InputMaskArray | InputMaskRegex | string;
export declare const stringMaskRegExp: Record<string, RegExp>;
export declare const stringMaskToArray: (mask: string, regexps?: typeof stringMaskRegExp) => (RegExp | string)[];
export declare const regexMaskToFn: (regex: RegExp, replacer: (...args: ReplaceArgs) => string) => InputMaskFn;
export declare const maskArrayToFn: (maskArray: InputMaskArray) => InputMaskFn;
export declare const anyMaskToFn: (mask: InputMask, regexps?: Record<string, RegExp>) => InputMaskFn;
export interface EventLike {
    target: EventTarget | null;
    currentTarget: EventTarget | null;
}
export declare const createInputMask: <MaskEvent extends EventLike = KeyboardEvent | InputEvent | ClipboardEvent>(mask: InputMask, regexps?: Record<string, RegExp>) => ((ev: MaskEvent) => string);
export declare const createMaskPattern: <MaskEvent extends EventLike = KeyboardEvent | InputEvent | ClipboardEvent>(inputMask: (ev: MaskEvent) => string, pattern: (value?: string) => string) => ((ev: MaskEvent) => string);
