export type TapProps = {
    callback: (position: {
        x: number;
        y: number;
    }) => void;
    minimumTapLength?: number;
    maximumTapLength?: number;
};
export declare function tap(props: TapProps): (node: HTMLElement) => void;
