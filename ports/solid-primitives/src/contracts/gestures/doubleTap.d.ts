export type DoubleTapProps = {
    callback: (position: {
        x: number;
        y: number;
    }) => void;
    timeframe?: number;
    positionThreshold?: number;
};
export declare function doubleTap(props: DoubleTapProps): (node: HTMLElement) => void;
