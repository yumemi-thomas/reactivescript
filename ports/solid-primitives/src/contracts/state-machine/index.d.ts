import { type Accessor } from "solid-js";
export type StatesBase<TStateNames extends PropertyKey> = {
    [K in TStateNames]: {
        readonly input?: any;
        readonly value?: any;
        readonly to?: TStateNames;
    };
};
export type StateInput<T extends {
    input?: any;
}> = T extends {
    input: infer Input;
} ? Input : void;
export type StateValue<T extends {
    value?: any;
}> = T extends {
    value: infer Value;
} ? Value : undefined;
export type MachineStates<T extends StatesBase<keyof T>> = {
    [K in keyof T]: (input: StateInput<T[K]>, next: MachineNext<T, K>) => StateValue<T[K]>;
};
type MachineInitialDiscriminator<T extends StatesBase<keyof T>> = {
    [K in keyof T]: {
        type: K;
        input: StateInput<T[K]>;
    } | (T[K] extends {
        input: any;
    } ? never : K);
};
export type MachineInitial<T extends StatesBase<keyof T>> = MachineInitialDiscriminator<T>[keyof T];
export type MachineOptions<T extends StatesBase<keyof T>> = {
    states: MachineStates<T>;
    initial: MachineInitial<T>;
};
type MachineStateDiscriminator<T extends StatesBase<keyof T>> = {
    [K in keyof T]: {
        readonly type: K;
        readonly value: StateValue<T[K]>;
        readonly to: MachineNext<T, K>;
    };
};
export type MachineState<T extends StatesBase<keyof T>, K extends keyof T> = MachineStateDiscriminator<T>[K];
type PossibleNextKeys<T extends StatesBase<keyof T>, TKey extends keyof T> = Exclude<Extract<keyof T, T[TKey] extends {
    to: infer To;
} ? To : any>, TKey | symbol>;
export type MachineNext<T extends StatesBase<keyof T>, TKey extends keyof T> = {
    readonly [K in PossibleNextKeys<T, TKey>]: (input: StateInput<T[K]>) => void;
} & (<K extends PossibleNextKeys<T, TKey>>(...args: T[K] extends {
    input: infer Input;
} ? [to: K, input: Input] : [to: K, input?: undefined]) => void);
export declare function createMachine<T extends StatesBase<keyof T>>(options: MachineOptions<T>): Accessor<MachineState<T, keyof T>> & MachineState<T, keyof T>;
export {};
