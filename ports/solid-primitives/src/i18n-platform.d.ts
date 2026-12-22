type Span = { start: number; end: number; name: string; content: string };
export function dictionary(value: unknown, arrays: boolean): value is Record<string, unknown>;
export function own(value: unknown, key: string): unknown;
export function replacement(text: string, key: string, value: unknown): string;
export function placeholders(text: string): Span[];
export function tagRanges(text: string): Span[];
export function missingTag(tag: string, content: string): string;
export function proxy(translate: Function, path: string, join: Function): any;
