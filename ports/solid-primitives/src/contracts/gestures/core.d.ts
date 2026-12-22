export type PointerCallback = (activeEvents: PointerEvent[], event: PointerEvent) => void;
export declare function registerPointerListener(node: HTMLElement, downCallback?: PointerCallback, moveCallback?: PointerCallback, upCallback?: PointerCallback): () => void;
export declare const DEFAULT_DELAY = 300;
export declare const DEFAULT_MIN_SWIPE_DISTANCE = 60;
export declare function getCenterOfTwoPoints(node: HTMLElement, activeEvents: PointerEvent[]): {
    x: number;
    y: number;
};
