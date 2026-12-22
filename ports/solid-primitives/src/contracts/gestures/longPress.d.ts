export type LongPressProps = {
    callback: (position: {
        x: number;
        y: number;
    }) => void;
    threshold?: number;
    moveThreshold?: number;
};
export declare function longPress(props: LongPressProps): (node: HTMLElement) => void;
