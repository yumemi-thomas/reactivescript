import { createHydratableSingletonRoot } from "../../rootless.js";
import type { SetterValue } from "./common.js";
export type LocationState = {
    readonly hash: string;
    readonly host: string;
    readonly hostname: string;
    readonly href: string;
    readonly origin: string;
    readonly pathname: string;
    readonly port: string;
    readonly protocol: string;
    readonly search: string;
};
export type WritableLocationFields = Exclude<keyof LocationState, "origin">;
export type LocationSetterRecord = Partial<Record<WritableLocationFields, string>>;
export type LocationSetter = {
    (record: SetterValue<LocationState, LocationSetterRecord>): void;
    (key: WritableLocationFields, value: SetterValue<string>): void;
};
export type UpdateLocationMethod = "push" | "replace" | "navigate";
export type LocationFallbackInit = LocationState | string | URL;
export declare function updateLocation(href: string, method: UpdateLocationMethod): void;
export declare function setLocationFallback(fallback: LocationFallbackInit): void;
export declare function createLocationState(fallback?: LocationFallbackInit): [
    state: LocationState,
    setters: {
        push: LocationSetter;
        replace: LocationSetter;
        navigate: LocationSetter;
    }
];
export declare const useSharedLocationState: ReturnType<typeof createHydratableSingletonRoot<ReturnType<typeof createLocationState>>>;
export declare const _useLocationState: (useShared: boolean) => ReturnType<typeof createLocationState>;
