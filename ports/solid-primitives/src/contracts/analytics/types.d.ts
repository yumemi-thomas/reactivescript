import type { Accessor } from "solid-js";
export type PageProperties = {
    path?: string;
    url?: string;
    title?: string;
    referrer?: string;
    [key: string]: unknown;
};
export type TrackProperties = Record<string, unknown>;
export type IdentifyTraits = Record<string, unknown>;
export type EventMeta = {
    rid: string;
    ts: number;
};
export type PagePayload = {
    type: "page";
    properties: PageProperties;
    meta: EventMeta;
};
export type TrackPayload = {
    type: "track";
    event: string;
    properties: TrackProperties;
    meta: EventMeta;
};
export type IdentifyPayload = {
    type: "identify";
    userId: string;
    traits: IdentifyTraits;
    meta: EventMeta;
};
export type AnyPayload = PagePayload | TrackPayload | IdentifyPayload;
export type PluginArgs<P extends AnyPayload> = {
    payload: P;
    config: Record<string, unknown>;
    abort: () => void;
};
export interface AnalyticsPlugin {
    name: string;
    config?: Record<string, unknown>;
    initialize?: (args: {
        config: Record<string, unknown>;
    }) => void | Promise<void>;
    loaded?: () => boolean;
    page?: (args: PluginArgs<PagePayload>) => void | Promise<void>;
    track?: (args: PluginArgs<TrackPayload>) => void | Promise<void>;
    identify?: (args: PluginArgs<IdentifyPayload>) => void | Promise<void>;
}
export type AnalyticsOptions = {
    queueLimit?: number;
    retryInterval?: number;
    drainInterval?: number;
    drainSize?: number;
};
export type AnalyticsControls = {
    page(properties?: PageProperties): void;
    track(event: string, properties?: TrackProperties): void;
    identify(userId: string, traits?: IdentifyTraits): void;
    use(plugin: AnalyticsPlugin): void;
    reset(): void;
    drain(): Promise<void>;
};
export type ReactiveAnalyticsControls = AnalyticsControls & {
    pendingCount: Accessor<number>;
};
