import { type Accessor } from "solid-js";
import type { JSX } from "@solidjs/web";
type MatchCases<IsPartial extends boolean, Cases> = [IsPartial] extends [true] ? Partial<Cases> : Cases;
type MatchTagKeyProp<TagKey extends string | number> = [TagKey] extends ["type"] ? {
    tag?: TagKey;
} : {
    tag: TagKey;
};
export declare function MatchTag<T extends {
    [k in TagKey]: string | number;
}, TagKey extends string | number = "type">(props: {
    on: T | null | undefined;
    case: {
        [K in T[TagKey]]?: (v: Accessor<T & {
            [k in TagKey]: K;
        }>) => JSX.Element;
    };
    fallback?: JSX.Element;
    partial: true;
} & MatchTagKeyProp<TagKey>): JSX.Element;
export declare function MatchTag<T extends {
    [k in TagKey]: string | number;
}, TagKey extends string | number = "type", IsPartial extends boolean = false>(props: {
    on: T | null | undefined;
    case: MatchCases<IsPartial, {
        [K in T[TagKey]]: (v: Accessor<T & {
            [k in TagKey]: K;
        }>) => JSX.Element;
    }>;
    fallback?: JSX.Element;
    partial?: IsPartial;
} & MatchTagKeyProp<TagKey>): JSX.Element;
export { MatchTag as MatchField };
export declare function MatchValue<T extends string | number>(props: {
    on: T | null | undefined;
    case: {
        [K in T]?: (v: K) => JSX.Element;
    };
    fallback?: JSX.Element;
    partial: true;
}): JSX.Element;
export declare function MatchValue<T extends string | number, IsPartial extends boolean = false>(props: {
    on: T | null | undefined;
    case: MatchCases<IsPartial, {
        [K in T]: (v: K) => JSX.Element;
    }>;
    fallback?: JSX.Element;
    partial?: IsPartial;
}): JSX.Element;
