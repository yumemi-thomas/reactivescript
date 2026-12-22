import type { Accessor } from "solid-js";
export type BatteryReading = {
    charging: boolean;
    chargingTime: number;
    dischargingTime: number;
    level: number;
};
export declare const makeBattery: (onChange: (reading: BatteryReading) => void) => VoidFunction;
export declare const createBattery: () => Accessor<BatteryReading | undefined>;
