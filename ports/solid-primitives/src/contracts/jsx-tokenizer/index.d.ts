import { type Accessor, type Component, type ResolvedElement } from "solid-js";
import { type JSX } from "@solidjs/web";
import type { NoInfer } from "../../utils.js";
declare const $TYPE: unique symbol;
declare const $TOKENIZER: unique symbol;
export type JSXTokenizer<TData> = {
    [$TOKENIZER]: symbol;
    [$TYPE]: TData;
};
export type JSXTokenizerData<TParser extends JSXTokenizer<any>> = TParser[typeof $TYPE];
export type TokenElement<TData> = JSX.Element & {
    data: TData;
    [$TOKENIZER]: symbol;
};
export type TokenComponent<TProps extends object, TData = TProps> = Component<TProps> & JSXTokenizer<TData>;
export declare function createTokenizer<T>(options?: {
    name: string;
}): JSXTokenizer<T>;
export declare function createToken<TProps extends object, TData>(tokenizer: JSXTokenizer<TData>, tokenData: NoInfer<(props: TProps) => TData>, render?: (props: TProps) => JSX.Element): TokenComponent<TProps, TData>;
export declare function createToken<TData extends object>(tokenizer: JSXTokenizer<TData>, tokenData?: undefined, render?: (props: TData) => JSX.Element): TokenComponent<TData>;
export declare function createToken<TProps extends object, TData>(tokenData: (props: TProps) => TData, render?: (props: TProps) => JSX.Element): TokenComponent<TProps, TData>;
export declare function createToken<TData extends object>(tokenData?: undefined, render?: (props: TData) => JSX.Element): TokenComponent<TData>;
export declare function createObjectToken<TProps extends object, TData>(tokenizer: JSXTokenizer<TData>, tokenData: NoInfer<(props: TProps) => TData>): TokenComponent<TProps, TData>;
export declare function createObjectToken<TData extends object>(tokenizer: JSXTokenizer<TData>, tokenData?: undefined): TokenComponent<TData>;
export declare function createObjectToken<TProps extends object, TData>(tokenData: (props: TProps) => TData): TokenComponent<TProps, TData>;
export declare function createObjectToken<TData extends object>(tokenData?: undefined): TokenComponent<TData>;
export declare function resolveTokens<TData>(tokenizer: JSXTokenizer<TData>, fn: Accessor<JSX.Element>, options?: {
    includeJSXElements?: false;
}): Accessor<TokenElement<TData>[]>;
export declare function resolveTokens<TData>(tokenizer: JSXTokenizer<TData>, fn: Accessor<JSX.Element>, options: {
    includeJSXElements: true;
}): Accessor<(TokenElement<TData> | ResolvedElement)[]>;
export declare function resolveTokens<TTokenizers extends readonly JSXTokenizer<any>[]>(tokenizers: TTokenizers, fn: Accessor<JSX.Element>, options?: {
    includeJSXElements?: false;
}): Accessor<TokenElement<JSXTokenizerData<TTokenizers[number]>>[]>;
export declare function resolveTokens<TTokenizers extends readonly JSXTokenizer<any>[]>(tokenizers: TTokenizers, fn: Accessor<JSX.Element>, options: {
    includeJSXElements: true;
}): Accessor<(TokenElement<JSXTokenizerData<TTokenizers[number]>> | ResolvedElement)[]>;
export declare function isToken<TData>(tokenizer: JSXTokenizer<TData>, value: unknown | TokenElement<TData>): value is TokenElement<TData>;
export declare function isToken<TTokenizers extends readonly JSXTokenizer<any>[]>(tokenizers: TTokenizers, value: unknown | TokenElement<JSXTokenizerData<TTokenizers[number]>>): value is TokenElement<JSXTokenizerData<TTokenizers[number]>>;
export {};
