import type { Alignment, ComputePositionOptions, ComputePositionResult, Padding, Placement, Point, PositionOptions, Rect, ReferenceElement, Side, Sides, Size, Strategy } from "./types.js";
export declare const getSide: (placement: Placement) => Side;
export declare const getAlignment: (placement: Placement) => Alignment | undefined;
export declare const getOppositePlacement: (placement: Placement) => Placement;
export declare function normalizePadding(padding: Padding | undefined): Sides;
type RectLike = {
    x?: number;
    y?: number;
    left?: number;
    top?: number;
    width: number;
    height: number;
};
export declare const toRect: (r: RectLike) => Rect;
export type SolveExtras = {
    origin?: Point;
    scale?: Point;
    arrow?: Size & {
        padding?: number;
    };
};
export declare function computePositionFromRects(reference: Rect, floating: Size, clipping: Rect, options?: PositionOptions, extras?: SolveExtras): ComputePositionResult;
export declare function getClippingRect(floating: Element, boundary: PositionOptions["boundary"], rootBoundary?: PositionOptions["rootBoundary"]): Rect;
export declare function getOriginAndScale(floating: HTMLElement, strategy: Strategy): {
    origin: Point;
    scale: Point;
};
export declare const getOrigin: (floating: HTMLElement, strategy: Strategy) => Point;
export declare function computePosition(reference: ReferenceElement, floating: HTMLElement, options?: ComputePositionOptions): ComputePositionResult;
export {};
