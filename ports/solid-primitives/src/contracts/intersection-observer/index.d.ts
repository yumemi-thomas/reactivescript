import { NotReadyError } from "solid-js";
import type { Accessor } from "solid-js";
import { type FalsyValue, type MaybeAccessor } from "../../utils.js";
export { NotReadyError };
export type AddIntersectionObserverEntry = (el: Element) => void;
export type RemoveIntersectionObserverEntry = (el: Element) => void;
export type EntryCallback = (entry: IntersectionObserverEntry, instance: IntersectionObserver) => void;
export type AddViewportObserverEntry = {
    (el: Element, callback: MaybeAccessor<EntryCallback>): void;
    (callback: MaybeAccessor<EntryCallback>): (el: Element) => void;
};
export type RemoveViewportObserverEntry = (el: Element) => void;
export type CreateViewportObserverReturnValue = [
    AddViewportObserverEntry,
    {
        remove: RemoveViewportObserverEntry;
        start: () => void;
        stop: () => void;
        instance: IntersectionObserver;
    }
];
export declare function makeIntersectionObserver(elements: Element[], onChange: IntersectionObserverCallback, options?: IntersectionObserverInit): {
    add: AddIntersectionObserverEntry;
    remove: RemoveIntersectionObserverEntry;
    start: VoidFunction;
    reset: VoidFunction;
    stop: VoidFunction;
    instance: IntersectionObserver;
};
export declare function createIntersectionObserver(elements: Accessor<Element[]>, options?: MaybeAccessor<IntersectionObserverInit>): readonly [entries: readonly IntersectionObserverEntry[], isVisible: (el: Element) => boolean];
export declare function createViewportObserver(elements: MaybeAccessor<Element[]>, callback: EntryCallback, options?: IntersectionObserverInit): CreateViewportObserverReturnValue;
export declare function createViewportObserver(initial: MaybeAccessor<[Element, EntryCallback][]>, options?: IntersectionObserverInit): CreateViewportObserverReturnValue;
export declare function createViewportObserver(options?: IntersectionObserverInit): CreateViewportObserverReturnValue;
export type VisibilitySetter<Ctx extends {} = {}> = (entry: IntersectionObserverEntry, context: Ctx & {
    visible: boolean;
}) => boolean;
export declare function createVisibilityObserver(element: Accessor<Element | FalsyValue> | Element, options?: IntersectionObserverInit & {
    initialValue?: boolean;
}, setter?: MaybeAccessor<VisibilitySetter>): Accessor<boolean>;
export declare const Occurrence: {
    readonly Entering: "Entering";
    readonly Leaving: "Leaving";
    readonly Inside: "Inside";
    readonly Outside: "Outside";
};
export type Occurrence = (typeof Occurrence)[keyof typeof Occurrence];
export declare function getOccurrence(isIntersecting: boolean, prevIsIntersecting: boolean | undefined): Occurrence;
export declare function withOccurrence<Ctx extends {}>(setter: MaybeAccessor<VisibilitySetter<Ctx & {
    occurrence: Occurrence;
}>>): () => VisibilitySetter<Ctx>;
export declare const DirectionX: {
    readonly Left: "Left";
    readonly Right: "Right";
    readonly None: "None";
};
export type DirectionX = (typeof DirectionX)[keyof typeof DirectionX];
export declare const DirectionY: {
    readonly Top: "Top";
    readonly Bottom: "Bottom";
    readonly None: "None";
};
export type DirectionY = (typeof DirectionY)[keyof typeof DirectionY];
export declare function getDirection(rect: DOMRectReadOnly, prevRect: DOMRectReadOnly | undefined, intersecting: boolean): {
    directionX: DirectionX;
    directionY: DirectionY;
};
export declare function withDirection<Ctx extends {}>(callback: MaybeAccessor<VisibilitySetter<Ctx & {
    directionX: DirectionX;
    directionY: DirectionY;
}>>): () => VisibilitySetter<Ctx>;
