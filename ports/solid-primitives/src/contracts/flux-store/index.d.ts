import type { StoreSetter } from "solid-js";
export type AnyFunction = (...args: any[]) => any;
export type AnyFunctionsRecord = {
    readonly [K in string]: AnyFunction;
};
export type Actions<T extends AnyFunctionsRecord> = {
    readonly [K in keyof T]: T[K];
};
export declare function createAction<T extends AnyFunction>(fn: T): T;
export declare function createActions<T extends AnyFunctionsRecord>(functions: T): Actions<T>;
export type FluxStore<TState extends object, TActions extends AnyFunctionsRecord, TGetters extends AnyFunctionsRecord = {}> = {
    state: TState;
    getters: TGetters;
    actions: Actions<TActions>;
};
export type FluxFactory<TState extends object, TActions extends AnyFunctionsRecord, TGetters extends AnyFunctionsRecord = {}> = (initialValueOverride?: TState | ((fallbackState: TState) => TState)) => FluxStore<TState, TActions, TGetters>;
export declare function createFluxStore<TState extends object, TActions extends AnyFunctionsRecord, TGetters extends AnyFunctionsRecord>(initialState: TState, createMethods: {
    getters: (state: TState) => TGetters;
    actions: (setState: StoreSetter<TState>, state: TState) => TActions;
}): FluxStore<TState, TActions, TGetters>;
export declare function createFluxStore<TState extends object, TActions extends AnyFunctionsRecord>(initialState: TState, createMethods: {
    actions: (setState: StoreSetter<TState>, state: TState) => TActions;
}): FluxStore<TState, TActions>;
export declare function createFluxStoreFactory<TState extends object, TActions extends AnyFunctionsRecord, TGetters extends AnyFunctionsRecord>(fallbackState: TState, createMethods: {
    getters: (state: TState) => TGetters;
    actions: (setState: StoreSetter<TState>, state: TState) => TActions;
}): FluxFactory<TState, TActions, TGetters>;
export declare function createFluxStoreFactory<TState extends object, TActions extends AnyFunctionsRecord>(fallbackState: TState, createMethods: {
    actions: (setState: StoreSetter<TState>, state: TState) => TActions;
}): FluxFactory<TState, TActions>;
