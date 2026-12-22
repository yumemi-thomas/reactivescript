// The factory owns these registrations. Solid disallows onCleanup in a ref.
import { getOwner, onCleanup } from "solid-js";
import { listen } from "./event-platform.js";

export function captureOwned(target, change) {
  const release = capture(target, change);
  if (getOwner()) onCleanup(release);
  return release;
}

export function capture(target, change) {
  const blur = listen(target, "blur", change, true);
  const focus = listen(target, "focus", change, true);
  return () => { blur(); focus(); };
}
