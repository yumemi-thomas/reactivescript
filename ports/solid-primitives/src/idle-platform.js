import { onCleanup, onSettled, runWithOwner } from "solid-js";
import { isServer } from "@solidjs/web";

export function connect(options, events, idleMs, promptMs, rules, publish) {
  if (isServer) {
    const noop = () => {};
    // the onSettled a browser makes takes a hydration id; the server takes it too, or every later key misses
    if (!options.startManually) onSettled(noop);
    return { start: noop, stop: noop, reset: noop, triggerIdle: noop };
  }
  const target = options.element ?? document;
  // Commands can follow one another before Solid flushes a pending write.
  let phase = "stopped", last = 0, ticket, disposed = false;
  function activity(event) {
    const now = Date.now();
    if (!rules.allow(last, now)) return;
    last = now;
    send("activity", event);
  }
  function send(command, event) {
    const next = rules.transition(phase, command);
    if (next === undefined) return;
    const notice = rules.notice(phase, command);
    if ((phase === "stopped") !== (next === "stopped")) {
      const method = next === "stopped" ? "removeEventListener" : "addEventListener";
      for (const name of events) target[method](name, activity);
    }
    clearTimeout(ticket);
    phase = next;
    // `publish` is an action: an owner being disposed is not an imperative scope, and its state is going away
    if (!disposed) publish(next);
    if (next === "active") ticket = setTimeout(() => send("prompt", event), idleMs);
    if (next === "prompt") ticket = setTimeout(() => send("idle", event), promptMs);
    if (notice) runWithOwner(null, () => options[notice]?.(event));
  }
  const manual = (command, type) => () => send(command, new CustomEvent(type));
  const stop = () => send("stop");
  // a block body: a value the callback returned would be a cleanup to Solid
  const autostart = manual("start", "mount");
  if (!options.startManually) onSettled(() => { autostart(); });
  // Disposal releases the listeners and the timer; it does not publish or notify.
  onCleanup(() => {
    disposed = true;
    send("stop");
  });
  return {
    stop,
    start: manual("start", "manualstart"),
    reset: manual("reset", "manualreset"),
    triggerIdle: manual("idle", "manualidle"),
  };
}
