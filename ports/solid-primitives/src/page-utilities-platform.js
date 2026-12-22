import { createEffect, createSignal, onCleanup, onSettled } from "solid-js";
import { isServer } from "@solidjs/web";
import { sharedConfig } from "solid-js/internal";
import { share } from "./singleton-owner.js";
import { listen } from "./event-platform.js";

function visibility(read) {
  const [get, set] = createSignal(sharedConfig.hydrating || read(), { ownedWrite: true });
  const update = () => { set(read()); };
  if (sharedConfig.hydrating) onSettled(update);
  onCleanup(listen(document, "visibilitychange", update));
  return get;
}
const shared = share(visibility, true);
export function observe(singleton, read) {
  if (isServer) {
    // Match the hydration-time visibility refresh in the client's owner tree.
    onSettled(() => {});
    return read;
  }
  return singleton && !sharedConfig.hydrating ? shared(read) : visibility(read);
}
export function prevent(target) {
  const block = event => event.preventDefault();
  target?.addEventListener("beforeunload", block);
  return () => target?.removeEventListener("beforeunload", block);
}
export function block(target, enabled) {
  if (!target) return;
  if (typeof enabled === "function") createEffect(enabled, value => value ? prevent(target) : undefined, { transparent: true });
  else if (enabled) onCleanup(prevent(target));
}
