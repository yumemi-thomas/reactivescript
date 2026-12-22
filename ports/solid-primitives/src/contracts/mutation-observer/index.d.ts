import { type MaybeAccessor } from "../../utils.js";
export type MutationObserverAdd = (target: Node, options?: MaybeAccessor<MutationObserverInit>) => void;
export type MutationObserverReturn = [
    add: MutationObserverAdd,
    rest: {
        start: VoidFunction;
        stop: VoidFunction;
        instance: MutationObserver;
        isSupported: boolean;
    }
];
export declare function createMutationObserver(initial: MaybeAccessor<Node | Node[]>, options: MutationObserverInit, callback: MutationCallback): MutationObserverReturn;
export declare function createMutationObserver(initial: MaybeAccessor<[Node, MutationObserverInit][]>, callback: MutationCallback): MutationObserverReturn;
export declare const mutationObserver: (options: MutationObserverInit, callback: MutationCallback) => ((target: Element) => void);
