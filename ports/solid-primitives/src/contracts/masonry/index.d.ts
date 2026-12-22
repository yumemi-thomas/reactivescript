import { type Accessor } from "solid-js";
import { type MaybeAccessor } from "../../utils.js";
export type MasonryItemData<T> = {
    source: T;
    order: Accessor<number>;
    margin: Accessor<number>;
    height: Accessor<number>;
    column: Accessor<number>;
};
export type MasonryOptions<TSource, TElement> = {
    source: Accessor<readonly TSource[] | false | null | undefined>;
    columns: MaybeAccessor<number>;
    mapHeight: (item: TSource) => MaybeAccessor<number>;
    mapElement: (data: MasonryItemData<TSource>, index: Accessor<number>) => TElement;
};
export type MasonryOptionsNoElements<TSource> = Omit<MasonryOptions<TSource, any>, "mapElement"> & {
    mapElement?: undefined;
};
export declare function createMasonry<TSource, TElement>(options: MasonryOptions<TSource, TElement>): Accessor<TElement[]> & {
    height: Accessor<number>;
};
export declare function createMasonry<TSource>(options: MasonryOptionsNoElements<TSource>): Accessor<MasonryItemData<TSource>[]> & {
    height: Accessor<number>;
};
