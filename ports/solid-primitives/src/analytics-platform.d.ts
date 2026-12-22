import type { AnalyticsProvider, ReactiveAnalyticsControls, AnalyticsPlugin, PageProperties } from "./contracts/analytics/index.js";
export function provider(make: Function): { Provider: typeof AnalyticsProvider; read(): ReactiveAnalyticsControls };
export function locationInfo(): PageProperties;
export function timestamp(): number;
export function interval(callback: VoidFunction, delay: number): VoidFunction;
export function inflight(): { add(task: Promise<void>): void; drain(): Promise<void> };
export function initialize(items: AnalyticsPlugin[], add: (plugin: AnalyticsPlugin) => void): void;
export function collect<T>(count: number, take: () => T | undefined): T[];
export function flag(): { raised(): boolean; raise(): void };
