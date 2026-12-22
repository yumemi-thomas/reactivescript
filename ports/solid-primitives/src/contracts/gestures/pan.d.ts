export type PanProps = {
    callback: (position: {
        x: number;
        y: number;
    }) => void;
};
export declare function pan(props: PanProps): (node: HTMLElement) => void;
