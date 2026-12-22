import type { AnalyticsControls } from "./types.js";
type Drainable = Pick<AnalyticsControls, "drain">;
export type BeforeLeaveEvent = {
    defaultPrevented: boolean;
    preventDefault(): void;
    retry(force?: boolean): void;
};
export declare function makeAnalyticsGuard(analytics: Drainable): [(event: BeforeLeaveEvent) => void, () => void];
export declare function createAnalyticsGuard(analytics: Drainable): (event: BeforeLeaveEvent) => void;
export {};
