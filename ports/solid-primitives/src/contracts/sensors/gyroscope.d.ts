export type GyroscopeReading = {
    alpha: number;
    beta: number;
    gamma: number;
};
export declare const makeGyroscope: (onChange: (orientation: GyroscopeReading) => void, options?: {
    interval?: number;
}) => VoidFunction;
export declare const createGyroscope: (interval?: number) => GyroscopeReading;
