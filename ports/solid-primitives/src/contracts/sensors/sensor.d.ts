import type { Accessor } from "solid-js";
export type SensorOptions = {
    frequency?: number;
};
export interface GenericSensor extends EventTarget {
    readonly activated: boolean;
    readonly hasReading: boolean;
    readonly timestamp: DOMHighResTimeStamp | undefined;
    start(): void;
    stop(): void;
}
export declare const makeSensor: <T extends GenericSensor>(SensorClass: {
    new (options?: any): T;
}, onChange: (sensor: T) => void, options?: SensorOptions) => VoidFunction | null;
export declare const createSensor: <T extends GenericSensor>(SensorClass: {
    new (options?: any): T;
}, options?: SensorOptions) => Accessor<T | undefined>;
