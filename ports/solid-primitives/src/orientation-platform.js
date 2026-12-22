import { createSignal, onCleanup, onSettled, runWithOwner } from "solid-js";
import { sharedConfig } from "solid-js/internal";
import { isServer } from "@solidjs/web";

// The screen's orientation is a browser question: the server has no screen and answers the portrait default. `type`
// names an angle for the legacy `window.orientation`, which has no type of its own.
const fallback = type => ({ angle: 0, type: type(0) });
function read(type) {
  if (isServer) return fallback(type);
  if (screen.orientation) return { angle: screen.orientation.angle, type: screen.orientation.type };
  const angle = window.orientation ?? 0;
  return { angle, type: type(angle) };
}

export function subscribe(type, notify) {
  if (isServer) return () => {};
  const target = screen.orientation ?? window;
  const event = target === window ? "orientationchange" : "change";
  const handle = () => runWithOwner(null, () => notify(read(type)));
  target.addEventListener(event, handle);
  return () => target.removeEventListener(event, handle);
}
// While the page hydrates, the signals start from the server's answer, so the text the server sent is the text the
// browser computes (10 SV-7c), and the screen is read once the page settles. onSettled takes a hydration id on both
// sides, so the server takes it too (its callback never runs there), or every later key on the page misses. A fresh
// mount reads the screen at once.
export function observe(type) {
  const hydrating = isServer || sharedConfig.hydrating;
  const initial = hydrating ? fallback(type) : read(type);
  const [angle, setAngle] = createSignal(initial.angle);
  const [kind, setKind] = createSignal(initial.type);
  const update = next => {
    setAngle(next.angle);
    setKind(next.type);
  };
  if (hydrating) onSettled(() => { if (!isServer) update(read(type)); });
  if (!isServer) onCleanup(subscribe(type, update));
  return { angle, type: kind };
}
