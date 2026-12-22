import type { Element } from "solid-js";
import type { ReactiveAnalyticsControls, AnalyticsPlugin, AnalyticsOptions } from "./types.js";
export declare function AnalyticsProvider(props: {
    plugins: AnalyticsPlugin[];
    options?: AnalyticsOptions;
    children: Element;
}): Element;
export declare const useAnalytics: () => ReactiveAnalyticsControls;
