import type { JSX } from "@solidjs/web";
export type BaseRecordDict = {
    readonly [K: string | number]: unknown;
};
export type BaseArrayDict = readonly unknown[];
export type BaseDict = BaseRecordDict | BaseArrayDict;
type JoinPath<A, B> = A extends string | number ? B extends string | number ? `${A}.${B}` : A : B extends string | number ? B : "";
type UnionToIntersection<U> = (U extends any ? (k: U) => void : never) extends (k: infer I) => void ? I : never;
export type Flatten<T extends BaseDict, P = {}> = number extends T ? BaseRecordDict : T extends (infer V)[] ? {
    readonly [K in JoinPath<P, number>]?: V;
} & (V extends BaseDict ? Partial<Flatten<V, JoinPath<P, number>>> : {}) : UnionToIntersection<{
    [K in keyof T]: T[K] extends BaseDict ? Flatten<T[K], JoinPath<P, K>> : never;
}[keyof T]> & {
    readonly [K in keyof T as JoinPath<P, K>]: T[K];
};
export declare function flatten<T extends BaseDict>(dict: T): Flatten<T>;
export type Prefixed<T extends BaseRecordDict, P extends string> = {
    readonly [K in keyof T as `${P}.${K & (string | number)}`]: T[K];
};
export declare const prefix: <T extends BaseRecordDict, P extends string>(dict: T, prefix: P) => Prefixed<T, P>;
export type BaseTemplateArgs = Record<string, unknown>;
export type Template<T extends BaseTemplateArgs> = string & {
    __template_args: T;
};
export type TemplateArgs<T extends Template<any>> = T extends Template<infer R> ? R : never;
export declare const template: <T extends BaseTemplateArgs>(source: string) => Template<T>;
export type TemplateResolver<O = string> = <T extends string>(template: T, ...args: ResolveArgs<T, O>) => O;
export declare const resolveTemplate: TemplateResolver;
export declare const identityResolveTemplate: TemplateResolver;
export declare const resolveRichTemplate: TemplateResolver<string | JSX.Element>;
export type RichTextTags = Record<string, (children: JSX.Element) => JSX.Element>;
export declare function richText(string: string, tags: RichTextTags): JSX.Element;
export type Resolved<T, O> = T extends (...args: any[]) => infer R ? R : T extends O ? O : T;
export type ResolveArgs<T, O> = T extends (...args: infer A) => any ? A : T extends Template<infer R> ? [args: R] : T extends O ? [args?: BaseTemplateArgs] : [];
export type Resolver<T, O> = (...args: ResolveArgs<T, O>) => Resolved<T, O>;
export type NullableResolver<T, O> = (...args: ResolveArgs<T, O>) => Resolved<T, O> | undefined;
export type Translator<T extends BaseRecordDict, O = string> = <K extends keyof T>(path: K, ...args: ResolveArgs<T[K], O>) => Resolved<T[K], O>;
export type NullableTranslator<T extends BaseRecordDict, O = string> = <K extends keyof T>(path: K, ...args: ResolveArgs<T[K], O>) => Resolved<T[K], O> | undefined;
export type MissingKeyHandler<O = string> = (path: string, ...args: any[]) => O | undefined;
export declare const missingKeyAsPath: MissingKeyHandler<any>;
export declare const missingKeyAsTemplate: <O = string>(resolveTemplate: TemplateResolver<O>) => MissingKeyHandler<O>;
export declare function translator<T extends BaseRecordDict, O = string>(dict: () => T, resolveTemplate?: TemplateResolver<O>, onMissingKey?: MissingKeyHandler<O>): Translator<T, O>;
export declare function translator<T extends BaseRecordDict, O = string>(dict: () => T | undefined, resolveTemplate?: TemplateResolver<O>, onMissingKey?: MissingKeyHandler<O>): NullableTranslator<T, O>;
export type Scopes<T extends string> = {
    [K in T]: K extends `${infer S}.${infer R}` ? S | `${S}.${Scopes<R>}` : never;
}[T];
export type Scoped<T extends BaseRecordDict, S extends Scopes<keyof T & string>> = {
    readonly [K in keyof T as K extends `${S}.${infer R}` ? R : never]: T[K];
};
export declare function scopedTranslator<T extends BaseRecordDict, O, S extends Scopes<keyof T & string>>(translator: Translator<T, O>, scope: S): Translator<Scoped<T, S>, O>;
export declare function scopedTranslator<T extends BaseRecordDict, O, S extends Scopes<keyof T & string>>(translator: NullableTranslator<T, O>, scope: S): NullableTranslator<Scoped<T, S>, O>;
export type ChainedTranslator<T extends BaseRecordDict, O = string> = {
    readonly [K in keyof T]: T[K] extends BaseRecordDict ? ChainedTranslator<T[K], O> : Resolver<T[K], O>;
};
export type NullableChainedTranslator<T extends BaseRecordDict, O = string> = {
    readonly [K in keyof T]: T[K] extends BaseRecordDict ? NullableChainedTranslator<T[K], O> : NullableResolver<T[K], O>;
};
export declare function chainedTranslator<T extends BaseRecordDict, O>(initDict: T, translate: Translator<T, O>, path?: string): ChainedTranslator<T, O>;
export declare function chainedTranslator<T extends BaseRecordDict, O>(initDict: T, translate: NullableTranslator<T, O>, path?: string): NullableChainedTranslator<T, O>;
export declare function proxyTranslator<T extends BaseRecordDict, O>(translate: Translator<T, O>, path?: string): ChainedTranslator<T, O>;
export declare function proxyTranslator<T extends BaseRecordDict, O>(translate: NullableTranslator<T, O>, path?: string): NullableChainedTranslator<T, O>;
export {};
