import { isServer } from "@solidjs/web";

export function connect({ intersect, computePositionFromRects, getSizeCssVars }) {
  const toRect = (r) => ({
    x: r.x ?? r.left ?? 0,
    y: r.y ?? r.top ?? 0,
    width: r.width,
    height: r.height,
  });
  function getViewportRect(doc) {
    const win = doc.defaultView;
    const el = doc.documentElement;
    const vv = win?.visualViewport;
    let scrollbarLeft = 0;
    if (win && (!vv || vv.scale === 1) && safeStyle(win, el)?.direction === "rtl") {
      if (el.clientWidth) scrollbarLeft = Math.max(0, win.innerWidth - el.clientWidth);
    }
    if (vv)
      return {
        x: vv.offsetLeft + scrollbarLeft,
        y: vv.offsetTop,
        width: vv.width,
        height: vv.height,
      };
    return {
      x: scrollbarLeft,
      y: 0,
      width: el.clientWidth || win?.innerWidth || 0,
      height: el.clientHeight || win?.innerHeight || 0,
    };
  }
  function getDocumentRect(doc) {
    const win = doc.defaultView;
    const el = doc.documentElement;
    return {
      x: -(win?.scrollX ?? 0),
      y: -(win?.scrollY ?? 0),
      width: Math.max(el.scrollWidth, el.clientWidth),
      height: Math.max(el.scrollHeight, el.clientHeight),
    };
  }
  const isRect = (value) =>
    typeof value === "object" &&
    value !== null &&
    "width" in value &&
    !("getBoundingClientRect" in value);
  function getClippingRect(floating, boundary, rootBoundary = "viewport") {
    const doc = floating.ownerDocument;
    let rect =
      rootBoundary === "viewport"
        ? getViewportRect(doc)
        : rootBoundary === "document"
          ? getDocumentRect(doc)
          : rootBoundary;
    if (boundary) {
      const rects = isRect(boundary)
        ? [boundary]
        : (Array.isArray(boundary) ? boundary : [boundary]).map((el) =>
            toRect(el.getBoundingClientRect()),
          );
      for (const r of rects) rect = intersect(rect, r);
    }
    return rect;
  }
  const ORIGIN_ZERO = { x: 0, y: 0 };
  const SCALE_ONE = { x: 1, y: 1 };
  function getParentElement(el) {
    if (el.assignedSlot) return el.assignedSlot;
    if (el.parentElement) return el.parentElement;
    const root = el.parentNode;
    return root?.host ?? null;
  }
  const CONTAINING_BLOCK_WILL_CHANGE = new Set([
    "transform",
    "translate",
    "rotate",
    "scale",
    "perspective",
    "filter",
    "backdrop-filter",
    "contain",
    "offset-path",
    "offset",
    "offset-position",
    "transform-style",
  ]);
  const ROOT_IGNORED_WILL_CHANGE = new Set(["filter", "backdrop-filter"]);
  const isSet = (v) => !!v && v !== "none";
  const establishesContainingBlock = (style, isRoot = false) => {
    if (style.display === "contents") return false;
    if (
      isSet(style.transform) ||
      isSet(style.translate) ||
      isSet(style.rotate) ||
      isSet(style.scale) ||
      isSet(style.perspective) ||
      (!isRoot && (isSet(style.filter) || isSet(style.backdropFilter)))
    )
      return true;
    const s = style;
    if (
      isSet(s.offsetPath) ||
      s.contentVisibility === "auto" ||
      s.contentVisibility === "hidden" ||
      s.transformStyle === "preserve-3d"
    )
      return true;
    for (const token of (s.contain || "").split(/[\s,]+/))
      if (token === "paint" || token === "layout" || token === "strict" || token === "content")
        return true;
    for (const token of (s.willChange || "").split(/[\s,]+/))
      if (CONTAINING_BLOCK_WILL_CHANGE.has(token) && !(isRoot && ROOT_IGNORED_WILL_CHANGE.has(token)))
        return true;
    return false;
  };
  const safeStyle = (win, el) => {
    try {
      return win.getComputedStyle(el);
    } catch {
      return undefined;
    }
  };
  function getFixedContainingBlock(floating) {
    const win = floating.ownerDocument.defaultView;
    if (!win?.getComputedStyle) return null;
    for (let el = getParentElement(floating); el; el = getParentElement(el)) {
      let style;
      try {
        style = win.getComputedStyle(el);
      } catch {
        return null;
      }
      if (style && establishesContainingBlock(style, el === floating.ownerDocument.documentElement))
        return el;
    }
    return null;
  }
  const TOP_LAYER_SELECTORS = [":popover-open", ":modal", ":fullscreen"];
  const isTopLayer = (el) =>
    TOP_LAYER_SELECTORS.some((selector) => {
      try {
        return el.matches(selector);
      } catch {
        return false;
      }
    });
  function crossesShadowBoundary(el) {
    for (let node = el; node;) {
      if (node.assignedSlot) return true;
      if (node.parentElement) node = node.parentElement;
      else return !!node.parentNode && node.parentNode.nodeType !== 9;
    }
    return false;
  }
  function getAbsoluteContainingBlock(floating) {
    const doc = floating.ownerDocument;
    const win = doc.defaultView;
    if (!win?.getComputedStyle) return null;
    for (let el = getParentElement(floating); el; el = getParentElement(el)) {
      const style = safeStyle(win, el);
      if (!style) return null;
      if (isPositionedOrContainingBlock(style, el === doc.documentElement)) return el;
    }
    return null;
  }
  const isPositionedOrContainingBlock = (style, isRoot) =>
    style.display !== "contents" &&
    ((!!style.position && style.position !== "static") || establishesContainingBlock(style, isRoot));
  function getScale(el, rect) {
    const { offsetWidth, offsetHeight } = el;
    const ratio = (measured, css) => {
      if (!css || Math.abs(measured - css) <= 1) return 1;
      const r = measured / css;
      return Number.isFinite(r) && r > 0 ? r : 1;
    };
    return { x: ratio(rect.width, offsetWidth), y: ratio(rect.height, offsetHeight) };
  }
  function getBlockOriginAndScale(block) {
    const doc = block.ownerDocument;
    const rect = block.getBoundingClientRect();
    const scale = getScale(block, rect);
    const viewportScroller = block === doc.documentElement || block === doc.scrollingElement;
    const scrollLeft = viewportScroller ? 0 : block.scrollLeft;
    const scrollTop = viewportScroller ? 0 : block.scrollTop;
    return {
      origin: {
        x: rect.left + (block.clientLeft - scrollLeft) * scale.x,
        y: rect.top + (block.clientTop - scrollTop) * scale.y,
      },
      scale,
    };
  }
  function getOriginAndScale(floating, strategy) {
    const doc = floating.ownerDocument;
    const win = doc.defaultView;
    if (isTopLayer(floating))
      return strategy === "fixed"
        ? { origin: ORIGIN_ZERO, scale: SCALE_ONE }
        : { origin: { x: -(win?.scrollX ?? 0), y: -(win?.scrollY ?? 0) }, scale: SCALE_ONE };
    if (strategy === "fixed") {
      const block = getFixedContainingBlock(floating);
      return block ? getBlockOriginAndScale(block) : { origin: ORIGIN_ZERO, scale: SCALE_ONE };
    }
    const root = doc.documentElement;
    const ICB = { origin: { x: -(win?.scrollX ?? 0), y: -(win?.scrollY ?? 0) }, scale: SCALE_ONE };
    if (crossesShadowBoundary(floating)) {
      const block = getAbsoluteContainingBlock(floating);
      return block ? getBlockOriginAndScale(block) : ICB;
    }
    const parent = floating.offsetParent;
    const staticBody =
      !!parent && !!win && parent === doc.body && safeStyle(win, parent)?.position === "static";
    if (!parent || parent === root || staticBody) {
      if (win) {
        for (const el of staticBody && parent ? [parent, root] : [root]) {
          const style = safeStyle(win, el);
          if (style && isPositionedOrContainingBlock(style, el === root))
            return getBlockOriginAndScale(el);
        }
      }
      return ICB;
    }
    return getBlockOriginAndScale(parent);
  }
  const measure = (el) => {
    const { width, height } = el.getBoundingClientRect();
    return { width, height };
  };
  function computePosition(reference, floating, options = {}) {
    const strategy = options.strategy ?? "absolute";
    const rtl =
      options.rtl ?? floating.ownerDocument.defaultView?.getComputedStyle(floating).direction === "rtl";
    const solveOptions = { ...options, strategy, rtl };
    const solve = () => {
      const { origin, scale } = getOriginAndScale(floating, strategy);
      return computePositionFromRects(
        toRect(reference.getBoundingClientRect()),
        measure(floating),
        getClippingRect(floating, options.boundary, options.rootBoundary),
        solveOptions,
        {
          origin,
          scale,
          arrow: options.arrow?.element
            ? { ...measure(options.arrow.element), padding: options.arrow.padding }
            : undefined,
        },
      );
    };
    let result = solve();
    const apply = options.size?.apply;
    if (apply) {
      const before = measure(floating);
      apply({
        availableWidth: result.middlewareData.availableWidth,
        availableHeight: result.middlewareData.availableHeight,
        transformOrigin: result.middlewareData.transformOrigin,
        placement: result.placement,
        elements: { reference, floating },
      });
      const after = measure(floating);
      if (after.width !== before.width || after.height !== before.height) result = solve();
    }
    return result;
  }

  // css
  function applySizeCssVars(element, data) {
    for (const [name, value] of Object.entries(getSizeCssVars(data))) {
      element.style.setProperty(name, value);
    }
  }

  return {
    applySizeCssVars,
    autoUpdate: startMakeAutoUpdate,
    computePosition,
    getClippingRect,
    makeAutoUpdate: startMakeAutoUpdate,
  };
}

// autoUpdate
const SCROLLABLE = /auto|scroll|overlay|hidden|clip/;
function getParent(node) {
  if (node.assignedSlot) return node.assignedSlot;
  if (node.parentElement) return node.parentElement;
  const root = node.getRootNode();
  return root instanceof ShadowRoot ? root.host : null;
}
function getScrollParents(node) {
  const win = node.ownerDocument.defaultView;
  const { body, documentElement } = node.ownerDocument;
  const result = [];
  let el = getParent(node);
  while (el && el !== body && el !== documentElement) {
    const style = win?.getComputedStyle(el);
    if (style && SCROLLABLE.test(style.overflow + style.overflowX + style.overflowY)) result.push(el);
    el = getParent(el);
  }
  return result;
}
const getContext = (reference) => ("nodeType" in reference ? reference : reference.contextElement);
const rectKey = (reference, floating) => {
  const r = reference.getBoundingClientRect();
  const f = floating.getBoundingClientRect();
  return `${r.x ?? r.left},${r.y ?? r.top},${r.width},${r.height}|${f.width},${f.height}`;
};
export function startMakeAutoUpdate(reference, floating, update, options = {}) {
  const {
    ancestorScroll = true,
    ancestorResize = true,
    elementResize = true,
    animationFrame = false,
  } = options;
  const win = floating.ownerDocument?.defaultView;
  if (!win) return () => {};
  const cleanups = [];
  let done = false;
  // EventTarget deduplicates listeners by identity. Each registration owns its own listener.
  function deliver(event) { if (!done) update.call(this, event); }
  const listen = (target, type) => {
    if (!target) return;
    target.addEventListener(type, deliver, { passive: true });
    cleanups.push(() => target.removeEventListener(type, deliver));
  };
  const context = getContext(reference);
  if (ancestorScroll) {
    const targets = new Set([win]);
    if (win.visualViewport) targets.add(win.visualViewport);
    if (context) for (const el of getScrollParents(context)) targets.add(el);
    for (const el of getScrollParents(floating)) targets.add(el);
    for (const target of targets) listen(target, "scroll");
  }
  if (ancestorResize) {
    listen(win, "resize");
    listen(win.visualViewport, "resize");
  }
  if (elementResize && typeof win.ResizeObserver === "function") {
    const observer = new win.ResizeObserver(() => { if (!done) update(); });
    if (context) observer.observe(context);
    observer.observe(floating);
    cleanups.push(() => observer.disconnect());
  }
  if (animationFrame && typeof win.requestAnimationFrame === "function") {
    let previous = rectKey(reference, floating);
    let frame = win.requestAnimationFrame(function tick() {
      const next = rectKey(reference, floating);
      if (next !== previous) {
        previous = next;
        update();
      }
      if (!done) frame = win.requestAnimationFrame(tick);
    });
    cleanups.push(() => win.cancelAnimationFrame(frame));
  }
  return () => {
    if (done) return;
    done = true;
    for (const cleanup of cleanups) cleanup();
    cleanups.length = 0;
  };
}

export function pixel(value) {
  const scale = (!isServer && globalThis.devicePixelRatio) || 1;
  return Math.round(value * scale) / scale;
}
