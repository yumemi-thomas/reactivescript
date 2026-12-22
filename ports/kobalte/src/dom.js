// The DOM and Solid event boundaries. No component state lives here.
export function callHandler(event, handler) {
  if (Array.isArray(handler)) handler[0](handler[1], event);
  else handler?.(event);
}

export function setRef(ref, element) {
  if (Array.isArray(ref)) for (const child of ref) setRef(child, element);
  else if (typeof ref === "function") ref(element);
}

export function measure(element, initial) {
  const style = element.style;
  style.transitionDuration = "0s";
  style.animationName = "none";
  const { width, height } = element.getBoundingClientRect();
  if (!initial) restore(element);
  return { width, height };
}

export function restore(element) {
  element.style.transitionDuration = "";
  element.style.animationName = "";
}

export function combineStyle(defaults, style) {
  if (typeof style !== "string") return { ...defaults, ...style };
  const prefix = Object.entries(defaults).filter(([, value]) => value != null)
    .map(([name, value]) => name + ":" + value + ";").join("");
  return prefix + style;
}

export const frame = fn => requestAnimationFrame(fn);
export const cancelFrame = id => cancelAnimationFrame(id);
export const delay = (fn, ms = 0) => setTimeout(fn, ms);
export const cancelDelay = id => clearTimeout(id);

// Compute DOM order on each user interaction, so a keyed reorder takes
// effect synchronously without installing a document-wide MutationObserver.
export function ordered(items) {
  return items.filter(item => !item.disabled && item.element.isConnected)
    .sort((a, b) => a.element.compareDocumentPosition(b.element) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1);
}
export function focus(element) { element?.focus({ preventScroll: true }); }
export function enteredBackwards(event) {
  return !!(event.relatedTarget && !event.currentTarget.contains(event.relatedTarget) && event.currentTarget.compareDocumentPosition(event.relatedTarget) & Node.DOCUMENT_POSITION_FOLLOWING);
}
export function rtl(event) { return getComputedStyle(event.currentTarget).direction === "rtl"; }
export function asList(value) {
  return value === undefined ? undefined : value === null ? [] : Array.isArray(value) ? value : [value];
}

export const leftCollection = event => !event.currentTarget.contains(event.relatedTarget);
export function webkitFocus(event) {
  if (/AppleWebKit/.test(navigator.userAgent) && !/Chrome|Chromium/.test(navigator.userAgent)) {
    focus(event.currentTarget);
  }
}

export function indicatorRect(tab, vertical, direction) {
  const { offsetWidth: width, offsetHeight: height, offsetTop, offsetLeft } = tab;
  const rightToLeft = (direction ?? getComputedStyle(tab).direction) === "rtl";
  const offset = rightToLeft ? offsetLeft + width - (tab.offsetParent?.offsetWidth ?? width) : offsetLeft;
  return {
    transform: vertical ? "translateY(" + offsetTop + "px)" : "translateX(" + offset + "px)",
    width: vertical ? undefined : width + "px",
    height: vertical ? height + "px" : undefined,
  };
}

export function watchPanel(panel, update) {
  const observer = new MutationObserver(update);
  observer.observe(panel, {
    subtree: true, childList: true, attributes: true,
    attributeFilter: ["tabindex", "disabled", "hidden", "inert", "href", "contenteditable"],
  });
  return () => observer.disconnect();
}

export function range(first, last) {
  return Array.from({ length: last - first + 1 }, (_, index) => first + index);
}

export function preload(src, crossOrigin, referrerPolicy, finish) {
  const image = new window.Image();
  if (crossOrigin != null && crossOrigin !== false) image.crossOrigin = crossOrigin === true ? "" : crossOrigin;
  if (referrerPolicy != null && referrerPolicy !== false) image.referrerPolicy = referrerPolicy;
  let active = true;
  image.onload = () => { if (active) finish(true); };
  image.onerror = () => { if (active) finish(false); };
  image.src = src;
  return () => { active = false; };
}
export const isRenderer = value => typeof value === "function";

export function requireTag(as) {
  if (!as) throw new Error("[kobalte]: Polymorphic is missing the required `as` prop.");
  return as;
}
export const stringFallback = value => typeof value === "string" ? value : undefined;
