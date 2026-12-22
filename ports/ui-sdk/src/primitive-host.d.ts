// Generic public contracts adapted from packages/solid/src/use-primitive.tsx. See NOTICE.
import type { OptionsOf, PartAttributes, Primitive, PropsOf, SlotName, StateOf, TypesOf } from "@ui-sdk/core"
import type { PrimitiveGeneric } from "@ui-sdk/core/renderer"
import type { JSX } from "@solidjs/web"
export type { PartAttributes }
export type PrimitiveHandle<P extends Primitive> = {
    /** The primitive it's an instance of. */
    primitive: P;
    /** The core instance `usePrimitive` made, with its `get()`, `part()` and `api`. */
    instance: ReturnType<P>;
    /** The instance's state now. Reading it doesn't track; parts read theirs from `usePart`. */
    readonly state: TypesOf<P>["state"];
    /** The methods its definition declares, like Tabs' `setValue`. */
    api: TypesOf<P>["api"];
    /** Whether a slot's element should exist. Reading it in a tracking scope, like a `Show` condition, tracks it. */
    present: <S extends SlotName<P>>(name: S, props?: () => PropsOf<P, S>) => boolean;
    /**
     * Props for a slot's element: its attributes, listeners and ref, merged
     * with the user's props, whose handlers run first. Call it in the part's
     * body and spread the result, so the attributes update in place.
     */
    slot: <S extends SlotName<P>>(name: S, props?: () => PropsOf<P, S>, user?: Record<string, any>) => Record<string, any>;
};
declare function usePrimitive<P extends Primitive>(primitive: P, options: () => OptionsOf<P>): PrimitiveHandle<P>;
export type RenderProp<State = {}> = (props: Record<string, any>, state: State) => JSX.Element;
export type PartProps<Tag extends keyof JSX.IntrinsicElements, State = {}> = Omit<JSX.IntrinsicElements[Tag], "class" | "style" | "children"> & {
    /** Class names, or a function of the part's state that returns them. */
    class?: JSX.ClassValue | ((state: State) => JSX.ClassValue);
    /** Styles, or a function of the part's state that returns them. */
    style?: JSX.CSSProperties | string | ((state: State) => JSX.CSSProperties | string | undefined);
    /** Renders your own element: a function of the props to spread and the part's state. */
    render?: RenderProp<State>;
    /** Content, or a function of the part's state that returns it. */
    children?: JSX.Element | ((state: State) => JSX.Element);
};
declare function usePart<P extends Primitive, S extends SlotName<P>, State extends StateOf<P, S> = StateOf<P, S>, T extends Tag = "div">(handle: P | PrimitiveHandle<P>, slot: S, part?: () => PropsOf<P, S>, props?: PartProps<T, State>, tag?: T): JSX.Element;
type Pascal<Name extends string> = Name extends `${infer Head}-${infer Tail}` ? `${Capitalize<Head>}${Pascal<Tail>}` : Capitalize<Name>;
type Tag = keyof JSX.IntrinsicElements;
type ElementProps<T extends Tag, State, Named> = Omit<PartProps<T, State>, keyof Named>;
type Props<Named, State, T extends Tag> = Named & ElementProps<T, State, Named>;
type RootSlot<P extends Primitive> = "root" & SlotName<P>;
type Known<X> = 0 extends 1 & X ? {} : X;
type NamedProps<P extends Primitive, S extends SlotName<P>> = Omit<Known<PropsOf<P, S>>, "id">;
type GenericOf<P> = P extends {
    generic?: infer G extends PrimitiveGeneric;
} ? G : never;
type Applied<G, T, U> = G & {
    T: T;
    U: U;
};
type DefaultOf<G extends PrimitiveGeneric, K extends "T" | "U"> = G extends {
    defaults: Record<K, infer D>;
} ? D & G[K] : G[K];
type OptionsIn<P extends Primitive, A> = [A] extends [never] ? OptionsOf<P> : A extends {
    options: infer O;
} ? O : OptionsOf<P>;
type StateIn<P extends Primitive, S extends SlotName<P>, A> = [A] extends [
    never
] ? Known<StateOf<P, S>> : A extends {
    state: Record<S, infer State>;
} ? State : Known<StateOf<P, S>>;
type PropsIn<P extends Primitive, S extends SlotName<P>, A> = [A] extends [
    never
] ? NamedProps<P, S> : A extends {
    props: Record<S, infer Named>;
} ? Named : NamedProps<P, S>;
type RootOf<P extends Primitive, T extends Tag | undefined> = [
    GenericOf<P>
] extends [never] ? (props: RootPropsIn<P, never, T>) => JSX.Element : <A extends GenericOf<P>["T"] = DefaultOf<GenericOf<P>, "T">, B extends GenericOf<P>["U"] = DefaultOf<GenericOf<P>, "U">>(props: GenericRootProps<P, Applied<GenericOf<P>, A, B>, T>) => JSX.Element;
type GenericRootProps<P extends Primitive, A extends PrimitiveGeneric, T extends Tag | undefined> = T extends Tag ? Props<A["options"] & NamedProps<P, RootSlot<P>>, StateIn<P, RootSlot<P>, A>, T> : A["options"] & {
    children?: JSX.Element;
};
type RootPropsIn<P extends Primitive, A, T extends Tag | undefined> = T extends Tag ? Props<OptionsIn<P, A> & PropsIn<P, RootSlot<P>, A>, StateIn<P, RootSlot<P>, A>, T> : OptionsIn<P, A> & {
    children?: JSX.Element;
};
type PartOf<P extends Primitive, S extends SlotName<P>, T extends Tag> = [
    GenericOf<P>
] extends [never] ? PartComponent<P, S, T> : GenericOf<P> extends {
    props: Record<S, unknown>;
} ? GenericPartComponent<P, S, T> : PartComponent<P, S, T>;
export interface PartComponent<P extends Primitive, S extends SlotName<P>, T extends Tag> {
    (props: Props<NamedProps<P, S>, [
        GenericOf<P>
    ] extends [never] ? Known<StateOf<P, S>> : StateIn<P, S, GenericOf<P>>, T>): JSX.Element;
}
export interface GenericPartComponent<P extends Primitive, S extends SlotName<P>, T extends Tag> {
    <A extends GenericOf<P>["T"] = DefaultOf<GenericOf<P>, "T">>(props: Props<(Applied<GenericOf<P>, A, unknown>["props"] & Record<S, unknown>)[S], StateIn<P, S, Applied<GenericOf<P>, A, unknown>>, T>): JSX.Element;
}
export type Parts<P extends Primitive, Tags extends {
    [S in SlotName<P>]?: Tag;
}> = {
    Root: RootOf<P, Tags extends {
        root: Tag;
    } ? Tags["root"] : undefined>;
} & {
    [S in keyof TypesOf<P>["slots"] as S extends Exclude<keyof Tags, "root"> & string ? Pascal<S> : never]: PartOf<P, S & SlotName<P>, NonNullable<Tags[S & keyof Tags]> & Tag>;
};
declare function createParts<P extends Primitive, Tags extends {
    [S in SlotName<P>]?: Tag;
}>(primitive: P, tags: Tags): Parts<P, Tags>;
export type Helpers = { usePrimitive: typeof usePrimitive; usePart: typeof usePart; createParts: typeof createParts }
export declare function bind(root: Function, part: Function): Helpers
