import { isServer } from "@solidjs/web";
import { singleton } from "./rootless-platform.js";

// Outside SSR, all consumers of a browser stream share one detached owner.
export function share(setup, fallback) {
  if (isServer) return () => () => fallback;
  return singleton((_, ...args) => setup(...args), null, () => false);
}
