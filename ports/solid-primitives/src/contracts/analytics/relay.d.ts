import type { AnalyticsPlugin, AnyPayload } from "./types.js";
export declare function createServerPlugin(fn: (payload: AnyPayload) => Promise<unknown>, options?: {
    name?: string;
    events?: Array<AnyPayload["type"]>;
}): AnalyticsPlugin;
