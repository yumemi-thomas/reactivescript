import { type Store } from "solid-js";
declare function trackStore<T extends object>(store: Store<T>): T;
export { trackStore };
