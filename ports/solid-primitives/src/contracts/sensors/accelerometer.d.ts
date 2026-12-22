import type { Accessor } from "solid-js";
export type AccelerometerReading = DeviceMotionEventAcceleration | null;
export declare const makeAccelerometer: (onChange: (acceleration: AccelerometerReading) => void, options?: {
    includeGravity?: boolean;
    interval?: number;
}) => VoidFunction;
export declare const createAccelerometer: (includeGravity?: boolean, interval?: number) => Accessor<AccelerometerReading | undefined>;
