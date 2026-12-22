export type RotateProps = {
    callback: (rotation: number, center: {
        x: number;
        y: number;
    }) => void;
};
export declare function rotate(props: RotateProps): (node: HTMLElement) => void;
