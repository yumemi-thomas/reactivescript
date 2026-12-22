import type { AnyPayload, AnalyticsPlugin } from "../types.js";
export declare function createSolidStartRelayPlugin(action: (payload: AnyPayload) => Promise<unknown>, options?: {
    name?: string;
    events?: Array<AnyPayload["type"]>;
}): AnalyticsPlugin;
