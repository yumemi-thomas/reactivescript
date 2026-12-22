import type { AnyPayload, AnalyticsPlugin } from "../types.js";
export declare function createTanStackRelayPlugin(fn: (input: {
    data: AnyPayload;
}) => Promise<void>, options?: {
    name?: string;
    events?: Array<AnyPayload["type"]>;
}): AnalyticsPlugin;
