export type PinchProps = {
    callback: (scale: number, pinchCenter: {
        x: number;
        y: number;
    }) => void;
};
export declare function pinch(props: PinchProps): (node: HTMLElement) => void;
