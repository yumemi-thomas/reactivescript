import { type Store } from "solid-js";
declare function trackDeep<T extends Store<object>>(store: T): T;
declare const deepTrack: typeof trackDeep;
export { trackDeep, deepTrack };
