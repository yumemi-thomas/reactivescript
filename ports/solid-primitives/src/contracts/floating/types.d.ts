export type Side = "top" | "right" | "bottom" | "left";
export type Alignment = "start" | "end";
export type Placement = Side | `${Side}-${Alignment}`;
export type Strategy = "absolute" | "fixed";
export type Point = {
    x: number;
    y: number;
};
export type Size = {
    width: number;
    height: number;
};
export type Rect = Point & Size;
export type Sides = {
    top: number;
    right: number;
    bottom: number;
    left: number;
};
export type Padding = number | Partial<Sides>;
export type VirtualElement = {
    getBoundingClientRect(): {
        x?: number;
        y?: number;
        left?: number;
        top?: number;
        width: number;
        height: number;
    };
    contextElement?: Element;
};
export type ReferenceElement = Element | VirtualElement;
export type OffsetOptions = number | {
    mainAxis?: number;
    crossAxis?: number;
};
export type FlipOptions = {
    fallbackPlacements?: readonly Placement[];
    padding?: Padding;
};
export type ShiftOptions = {
    padding?: Padding;
    crossAxis?: boolean;
    mainAxis?: boolean;
    limit?: boolean | {
        offset?: number;
    };
};
export type SizeApplyArgs = {
    availableWidth: number;
    availableHeight: number;
    transformOrigin: string;
    placement: Placement;
    elements: {
        reference: ReferenceElement;
        floating: HTMLElement;
    };
};
export type SizeOptions = {
    padding?: Padding;
    apply?: (args: SizeApplyArgs) => void;
};
export type ArrowOptions = {
    element: Element | null | undefined;
    padding?: number;
};
export type Boundary = Element | readonly Element[] | Rect;
export type RootBoundary = "viewport" | "document" | Rect;
export type PositionOptions = {
    placement?: Placement;
    strategy?: Strategy;
    rtl?: boolean;
    offset?: OffsetOptions;
    flip?: boolean | FlipOptions;
    shift?: boolean | ShiftOptions;
    size?: SizeOptions;
    boundary?: Boundary;
    rootBoundary?: RootBoundary;
};
export type ComputePositionOptions = PositionOptions & {
    arrow?: ArrowOptions;
};
export type ArrowData = {
    x?: number;
    y?: number;
    centerOffset: number;
};
export type MiddlewareData = {
    arrow?: ArrowData;
    flipped: boolean;
    shifted: boolean;
    shift: Point;
    availableWidth: number;
    availableHeight: number;
    transformOrigin: string;
};
export type ComputePositionResult = {
    x: number;
    y: number;
    placement: Placement;
    strategy: Strategy;
    middlewareData: MiddlewareData;
};
