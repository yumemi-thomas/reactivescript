import { type Accessor } from "solid-js";
import { type MaybeAccessor } from "../../utils.js";
import { type DismissableLayer, type DismissReason } from "./layer-stack.js";
export type DismissableExclude = Element | readonly Element[] | ((element: Element) => boolean);
export interface DismissableLayerOptions {
    onDismiss: (reason: DismissReason, event?: Event) => void;
    dismissible?: MaybeAccessor<boolean | undefined>;
    onDismissAttempt?: (reason: DismissReason, event?: Event) => void;
    exclude?: DismissableExclude;
    persistent?: MaybeAccessor<boolean | undefined>;
    disableOutsidePointerEvents?: boolean;
    parent?: DismissableLayer | undefined;
}
export interface MakeDismissableLayerOptions extends DismissableLayerOptions {
    element: Element;
}
export interface DismissableLayerControls {
    dismiss: (reason?: DismissReason, event?: Event) => void;
    cleanup: () => void;
    layer: DismissableLayer;
}
export declare function makeDismissableLayer(options: MakeDismissableLayerOptions): DismissableLayerControls;
export interface CreateDismissableLayerOptions extends DismissableLayerOptions {
    ref: MaybeAccessor<Element | null | undefined>;
}
export interface CreateDismissableLayerReturn {
    dismiss: (reason?: DismissReason, event?: Event) => void;
    isTop: Accessor<boolean>;
}
export declare function createDismissableLayer(options: CreateDismissableLayerOptions): CreateDismissableLayerReturn;
