import { createSignal, createEffect, createMemo } from "solid-js";
import { isServer } from "@solidjs/web";

export function connect({
  access,
  noop,
  makeEventListener: bindMakeEventListener,
  makeInteractOutside: bindMakeInteractOutside,
  pointerEvents,
  topLayer,
}) {
  const makeInteractOutside = (...args) => bindMakeInteractOutside(...args)();
  const makeEventListener = (...args) => bindMakeEventListener(...args)();
  // layer-stack
  const layers = [];
  let stackSignal;
  const getSignal = () =>
    (stackSignal ??= createSignal([], {
      ownedWrite: true,
    }));
  const notify = () => getSignal()[1](layers.slice());
  const lockedDocs = new Map();
  function updatePointerEvents() {
    const boundaries = new Map();
    layers.forEach((l, i) => {
      if (l.disableOutsidePointerEvents) {
        const doc = l.element.ownerDocument;
        if (doc) boundaries.set(doc, i);
      }
    });
    for (const [doc, saved] of lockedDocs) {
      if (boundaries.has(doc)) continue;
      if (doc.body) doc.body.style.pointerEvents = saved;
      lockedDocs.delete(doc);
    }
    for (const doc of boundaries.keys()) {
      const body = doc.body;
      if (!body) continue;
      if (!lockedDocs.has(doc)) lockedDocs.set(doc, body.style.pointerEvents);
      body.style.pointerEvents = "none";
    }
    layers.forEach((layer, i) => {
      const el = layer.element;
      if (!el.style) return;
      const boundary = boundaries.get(layer.element.ownerDocument);
      if (boundary !== undefined) {
        if (layer.prevPointerEvents === undefined) layer.prevPointerEvents = el.style.pointerEvents;
        el.style.pointerEvents = pointerEvents(i, boundary);
      } else if (layer.prevPointerEvents !== undefined) {
        el.style.pointerEvents = layer.prevPointerEvents;
        layer.prevPointerEvents = undefined;
      }
    });
  }
  function registerLayer(layer) {
    if (isServer) return () => {};
    layers.push(layer);
    updatePointerEvents();
    notify();
    return () => {
      const i = layers.indexOf(layer);
      if (i === -1) return;
      layers.splice(i, 1);
      const el = layer.element;
      if (layer.prevPointerEvents !== undefined && el.style) {
        el.style.pointerEvents = layer.prevPointerEvents;
        layer.prevPointerEvents = undefined;
      }
      updatePointerEvents();
      notify();
    };
  }
  function getLayerStack() {
    return layers.slice();
  }
  function useLayerStack() {
    if (isServer) return () => [];
    return getSignal()[0];
  }
  function getTopLayer() {
    return topLayer(layers);
  }
  function isTopLayer(layer) {
    return getTopLayer() === layer;
  }
  function isSelfOrAncestor(ancestor, layer) {
    for (let l = layer; l; l = l.parent) if (l === ancestor) return true;
    return false;
  }
  function isInsideLayer(layer, target) {
    if (layer.element.contains(target)) return true;
    const index = layers.indexOf(layer);
    return layers.some(
      (other, i) =>
        other !== layer &&
        (i > index || isSelfOrAncestor(layer, other.parent)) &&
        other.element.contains(target),
    );
  }

  // dismissable
  const handled = new WeakSet();
  const TOUCH_FOCUS_WINDOW = 700;
  const matchesExclude = (exclude, el) => {
    if (!exclude) return false;
    if (typeof exclude === "function") return exclude(el);
    if (Array.isArray(exclude)) return exclude.some((e) => e.contains(el));
    return exclude.contains(el);
  };
  const serverLayer = () => ({
    dismiss: noop,
    cleanup: noop,
    layer: {
      element: undefined,
      parent: undefined,
      persistent: false,
      disableOutsidePointerEvents: false,
    },
  });
  function makeDismissableLayer(options) {
    if (isServer) return serverLayer();
    const { element } = options;
    const layer = {
      element,
      parent: options.parent,
      get persistent() {
        return !!access(options.persistent);
      },
      disableOutsidePointerEvents: !!options.disableOutsidePointerEvents,
    };
    const request = (reason, event) => {
      if (access(options.dismissible) === false) options.onDismissAttempt?.(reason, event);
      else options.onDismiss(reason, event);
    };
    const pressedAsTop = new WeakSet();
    let pressTarget = null;
    let pressControl = null;
    let pressTimer;
    const clearPress = () => {
      window.clearTimeout(pressTimer);
      pressTimer = undefined;
      pressTarget = null;
      pressControl = null;
    };
    const auto = (reason, event) => {
      if (handled.has(event)) return;
      if (layer.persistent) return;
      if (reason === "outside-pointer" ? !pressedAsTop.has(event) : getTopLayer() !== layer) return;
      handled.add(event);
      request(reason, event);
    };
    const isFocusOfPress = (event) => {
      if (!pressTarget) return false;
      const target = event.composedPath()[0] ?? event.target;
      const isNode = (n) => !!n && typeof n.nodeType === "number" && typeof n.contains === "function";
      return (
        !!target &&
        (target === pressControl ||
          target === pressTarget ||
          (isNode(target) && (target.contains(pressTarget) || pressTarget.contains(target))))
      );
    };
    const unregister = registerLayer(layer);
    const onPress = (e) => {
      if (getTopLayer() === layer) pressedAsTop.add(e);
      clearPress();
      pressTarget = e.composedPath()[0] ?? e.target;
      pressControl = pressTarget?.closest?.("label")?.control ?? null;
      if (e.pointerType !== "touch" && !pressControl) pressTimer = window.setTimeout(clearPress, 0);
    };
    const onRelease = (e) => {
      if (!pressTarget || (e.pointerType !== "touch" && !pressControl)) return;
      window.clearTimeout(pressTimer);
      pressTimer = window.setTimeout(clearPress, TOUCH_FOCUS_WINDOW);
    };
    const onCancel = () => clearPress();
    let pressDoc;
    const pressTimerId = window.setTimeout(() => {
      pressDoc = element.ownerDocument;
      pressDoc.addEventListener("pointerdown", onPress, true);
      pressDoc.addEventListener("pointerup", onRelease, true);
      pressDoc.addEventListener("pointercancel", onCancel, true);
    }, 0);
    const stopEscape = makeEventListener(
      element.ownerDocument,
      "keydown",
      (e) => {
        if (e.key !== "Escape" || e.isComposing) return;
        auto("escape", e);
      },
      { capture: true },
    );
    const stopOutside = makeInteractOutside(element, {
      shouldExcludeElement: (el) => matchesExclude(options.exclude, el) || isInsideLayer(layer, el),
      onPointerDownOutside: (e) => auto("outside-pointer", e.detail.originalEvent),
      onFocusOutside: (e) => {
        if (isFocusOfPress(e.detail.originalEvent)) return;
        auto("outside-focus", e.detail.originalEvent);
      },
    });
    let cleaned = false;
    const cleanup = () => {
      if (cleaned) return;
      cleaned = true;
      stopEscape();
      stopOutside();
      window.clearTimeout(pressTimerId);
      clearPress();
      pressDoc?.removeEventListener("pointerdown", onPress, true);
      pressDoc?.removeEventListener("pointerup", onRelease, true);
      pressDoc?.removeEventListener("pointercancel", onCancel, true);
      unregister();
    };
    return {
      dismiss: (reason = "programmatic", event) => request(reason, event),
      cleanup,
      layer,
    };
  }
  function createDismissableLayer(options) {
    // The server makes the owners a browser makes (the effect and the memo each take a hydration id), or every later
    // key on a hydrating page misses; it answers what it answered before.
    if (isServer) {
      createEffect(noop, noop);
      return { dismiss: noop, isTop: createMemo(() => false) };
    }
    let current;
    const stack = useLayerStack();
    createEffect(
      () => access(options.ref) ?? undefined,
      (el) => {
        if (!el) return;
        const controls = makeDismissableLayer({
          element: el,
          get onDismiss() {
            return options.onDismiss;
          },
          get onDismissAttempt() {
            return options.onDismissAttempt;
          },
          get dismissible() {
            return options.dismissible;
          },
          get exclude() {
            return options.exclude;
          },
          get persistent() {
            return options.persistent;
          },
          get parent() {
            return options.parent;
          },
          disableOutsidePointerEvents: options.disableOutsidePointerEvents,
        });
        current = controls;
        return () => {
          controls.cleanup();
          if (current === controls) current = undefined;
        };
      },
    );
    const isTop = createMemo(() => {
      stack();
      return !!current && getTopLayer() === current.layer;
    });
    return { dismiss: (reason, event) => current?.dismiss(reason, event), isTop };
  }
  return {
    createDismissableLayer,
    getLayerStack,
    getTopLayer,
    isTopLayer,
    makeDismissableLayer,
    useLayerStack,
  };
}

export {
  instantiate as startMakeDismissableLayer,
  instantiate as startCreateDismissableLayer,
} from "./instantiate.js";
