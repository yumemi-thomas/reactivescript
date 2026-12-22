import { type Accessor } from "solid-js";
export type DismissReason = "escape" | "outside-pointer" | "outside-focus" | "programmatic";
export interface DismissableLayer {
    readonly element: Element;
    readonly parent: DismissableLayer | undefined;
    readonly persistent: boolean;
    readonly disableOutsidePointerEvents: boolean;
}
export interface LayerRecord extends DismissableLayer {
    prevPointerEvents?: string | undefined;
}
export declare function registerLayer(layer: LayerRecord): () => void;
export declare function getLayerStack(): DismissableLayer[];
export declare function useLayerStack(): Accessor<readonly DismissableLayer[]>;
export declare function getTopLayer(): DismissableLayer | undefined;
export declare function isTopLayer(layer: DismissableLayer): boolean;
export declare function isInsideLayer(layer: DismissableLayer, target: Node): boolean;
