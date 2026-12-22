import { createEffect, createMemo, createSignal, onCleanup, onSettled } from "solid-js";
import { sharedConfig } from "solid-js/internal";
import { isServer } from "@solidjs/web";

export function connect({ makeEventListener: bindMakeEventListener, access, bounds }) {
  const makeEventListener = (...args) => bindMakeEventListener(...args)();
  const NULLED_BOUNDS = bounds(null);
  function getElementBounds(element) {
    return bounds(isServer || !element ? null : element.getBoundingClientRect());
  }
  function createElementBounds(
    target,
    { trackMutation = true, trackResize = true, trackScroll = true } = {},
  ) {
    // The server makes the owners a hydrating browser makes (onSettled, the memo, the resize effect each take a
    // hydration id), or every later key on the page misses; it answers the nulled bounds, as before.
    if (isServer) {
      onSettled(() => {});
      createMemo(() => NULLED_BOUNDS);
      if (typeof target === "function" && trackResize) createEffect(() => {}, () => {});
      return NULLED_BOUNDS;
    }
    const isFn = typeof target === "function",
      [track, trigger] = createSignal(undefined, { equals: false });
    let calc;
    if (sharedConfig.hydrating) {
      calc = () => NULLED_BOUNDS;
      onSettled(() => {
        calc = () => getElementBounds(access(target));
        trigger();
      });
    } else if (isFn) {
      calc = () => getElementBounds(target());
      onSettled(trigger);
    } else calc = () => getElementBounds(target);
    const memo = createMemo(() => (track(), calc()));
    const bounds = {};
    Object.keys(NULLED_BOUNDS).forEach((key) => {
      Object.defineProperty(bounds, key, { get: () => memo()[key], enumerable: true });
    });
    if (trackResize) {
      const ro = new ResizeObserver(typeof trackResize === "function" ? trackResize(trigger) : trigger);
      if (isFn) {
        createEffect(
          () => target() || null,
          (el) => {
            if (el) ro.observe(el);
            return () => {
              if (el) ro.unobserve(el);
            };
          },
        );
      } else {
        ro.observe(target);
      }
      onCleanup(() => ro.disconnect());
    }
    if (trackScroll) {
      const scrollHandler = isFn
        ? (e) => {
            const el = target();
            el && e.target instanceof Node && e.target.contains(el) && trigger();
          }
        : (e) => e.target instanceof Node && e.target.contains(target) && trigger();
      makeEventListener(
        window,
        "scroll",
        typeof trackScroll === "function" ? trackScroll(scrollHandler) : scrollHandler,
        { capture: true },
      );
    }
    if (trackMutation) {
      const mo = new MutationObserver(
        typeof trackMutation === "function" ? trackMutation(trigger) : trigger,
      );
      mo.observe(document.body, {
        attributeFilter: ["style", "class"],
        subtree: true,
        childList: true,
      });
      onCleanup(() => mo.disconnect());
    }
    return bounds;
  }
  return {
    createElementBounds,
    getElementBounds,
  };
}
