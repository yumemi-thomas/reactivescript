import { type Element, type Context, type ContextProviderComponent, type FlowComponent } from "solid-js";
declare const $PROVIDER_PROPS = "@solid-primitives/context:provider-props";
export type ContextProviderProps = {
    children?: Element;
} & Record<string, unknown>;
export type ContextProvider<T extends ContextProviderProps> = (props: {
    children: Element;
} & T) => Element;
export type CreatedContextProvider<T extends ContextProviderProps> = ContextProvider<T> & {
    readonly [$PROVIDER_PROPS]: true;
};
export type ContextProviderOptions = {
    name?: string;
};
export declare function createContextProvider<T, P extends ContextProviderProps>(factoryFn: (props: P) => T, defaults?: T, options?: ContextProviderOptions): [provider: CreatedContextProvider<P>, useContext: () => Exclude<T, undefined>];
export declare function createOptionalContextProvider<T, P extends ContextProviderProps>(factoryFn: (props: P) => T, defaults?: T, options?: ContextProviderOptions): [provider: CreatedContextProvider<P>, useContext: () => T | undefined];
export declare function createLayeredContext<T, P extends ContextProviderProps>(factoryFn: (props: P, parent: T) => T, defaults: T, options?: ContextProviderOptions): [provider: CreatedContextProvider<P>, useContext: () => T];
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type MultiProviderItem<T> = T extends readonly [infer Provider, unknown] ? Provider extends CreatedContextProvider<infer ProviderProps> ? readonly [Provider, DistributiveOmit<ProviderProps, "children">] : Provider extends Context<infer Value> ? readonly [Provider, Value] : Provider extends ContextProviderComponent<infer Value> ? readonly [Provider, Value] : never : T extends FlowComponent ? T : never;
export declare function MultiProvider<const T extends readonly unknown[]>(props: {
    values: T & {
        [K in keyof T]: MultiProviderItem<T[K]>;
    };
    children: Element;
}): Element;
export declare function ContextConsumer<T>(props: {
    children: (value: T) => Element;
    fallback?: (() => Element) | Element;
    provider: (() => T | undefined) | Context<T>;
}): Element;
export {};
