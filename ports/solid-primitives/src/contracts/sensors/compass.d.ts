export type CompassOptions = {
    frequency?: number;
    referenceFrame?: "device" | "screen";
};
export type CompassReading = {
    x: number;
    y: number;
    z: number;
};
export declare const makeCompass: (onChange: (reading: CompassReading) => void, options?: CompassOptions) => VoidFunction | null;
export declare const createCompass: (options?: CompassOptions) => CompassReading;
