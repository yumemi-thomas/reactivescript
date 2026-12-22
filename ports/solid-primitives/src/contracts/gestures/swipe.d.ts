export type SwipeProps = {
    callback: (direction: "top" | "right" | "bottom" | "left") => void;
    parameters?: {
        timeframe?: number;
        minSwipeDistance?: number;
    };
};
export declare function swipe(props: SwipeProps): (node: HTMLElement) => void;
