import { createMemo } from "solid-js";
import { isServer } from "@solidjs/web";

export function watchDevices(publish) {
  const media = !isServer && navigator.mediaDevices;
  if (!media?.enumerateDevices) return () => {};
  let revision = 0, active = true;
  function refresh() {
    if (!active) return;
    const ticket = ++revision;
    media.enumerateDevices().then(
      list => { if (ticket === revision) publish(list); },
      () => { if (ticket === revision) publish([]); },
    );
  }
  refresh();
  media.addEventListener("devicechange", refresh);
  return () => {
    if (!active) return;
    active = false;
    revision++;
    media.removeEventListener("devicechange", refresh);
  };
}
export const selected = (compute, equals) => isServer ? () => [] : createMemo(compute, { equals });
