import type { AnalyticsPlugin, AnalyticsOptions, AnalyticsControls, ReactiveAnalyticsControls } from "./types.js";
export declare function makeAnalytics(plugins: AnalyticsPlugin[], options?: AnalyticsOptions, onQueueChange?: (size: number) => void): [AnalyticsControls, () => void];
export declare function createAnalytics(plugins: AnalyticsPlugin[], options?: AnalyticsOptions): ReactiveAnalyticsControls;
