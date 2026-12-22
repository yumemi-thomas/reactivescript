// The document work the RX components hand to JavaScript (dom.d.rx), as Asset.tsx, ClientOnly.tsx and ScriptOnce.tsx
// do it at the pin.
import { isServer } from "@tanstack/router-core/isServer";
import { isHydrating, onCleanup, onSettled } from "solid-js";

const INLINE_CSS_HYDRATION_ATTR = "data-tsr-inline-css";

/** Whether this render is the server's: the build's answer, else the router's. */
export const serverRender = router => isServer ?? router.isServer;
/** Whether the hydration-safe state says hydrated (ClientOnly's `globalHydrated`, once any instance has run). */
let globalHydrated = false;
export const hydratedAtStart = () => globalHydrated && !isHydrating();
export const markHydrated = () => { globalHydrated = true; };
/** useRelocateToHead, called in the component body as Asset.tsx calls it: onSettled and onCleanup are registered under
 * the component's owner on both builds (never in the ref callback, where Solid refuses a primitive), and the answer is
 * the ref that names the element. The element is moved into document.head once the render settles (a no-op when it is
 * there already, as after hydration in <head>) and removed when the owner is disposed. */
export function relocatedToHead() {
  let el;
  onSettled(() => { if (el && el.parentNode !== document.head) document.head.appendChild(el); });
  onCleanup(() => { if (el?.parentNode) el.parentNode.removeChild(el); });
  return e => { el = e; };
}
export const setTitle = text => { document.title = typeof text === "string" ? text : ""; };
/** Whether inline CSS renders in place (the build's TSS_INLINE_CSS_ENABLED, else the server). */
export const inlineCssEnabled = () => process.env.TSS_INLINE_CSS_ENABLED === "true" || (process.env.TSS_INLINE_CSS_ENABLED === undefined && isServer);
/** An inline style's text: its children, or for a placeholder the server-rendered style's (InlineCssStyle). */
export function inlineCssText(children) {
  if (children !== undefined) return children ?? "";
  return typeof document === "undefined" ? "" : document.querySelector(`style[${INLINE_CSS_HYDRATION_ATTR}]`)?.textContent ?? "";
}
export const inlineCssAttrs = attrs => ({ ...attrs, [INLINE_CSS_HYDRATION_ATTR]: "" });
export const isDataScript = attrs => typeof attrs?.type === "string" && attrs.type !== "" && attrs.type !== "text/javascript" && attrs.type !== "module";
/** A client script asset injected into document.head unless the document has it; the cleanup removes what it added. */
export function injectScript(attrs, children) {
  let script;
  if (attrs?.src) {
    const normSrc = (() => { try { return new URL(attrs.src, document.baseURI || window.location.href).href; } catch { return attrs.src; } })();
    if (Array.from(document.querySelectorAll("script[src]")).find(el => el.src === normSrc)) return undefined;
    script = document.createElement("script");
    for (const [key, value] of Object.entries(attrs)) if (value !== undefined && value !== false) script.setAttribute(key, typeof value === "boolean" ? "" : String(value));
    document.head.appendChild(script);
  } else if (typeof children === "string") {
    const typeAttr = typeof attrs?.type === "string" ? attrs.type : "text/javascript";
    const nonceAttr = typeof attrs?.nonce === "string" ? attrs.nonce : undefined;
    const existing = Array.from(document.querySelectorAll("script:not([src])")).find(el => {
      if (!(el instanceof HTMLScriptElement)) return false;
      return el.textContent === children && (el.getAttribute("type") ?? "text/javascript") === typeAttr && (el.getAttribute("nonce") ?? undefined) === nonceAttr;
    });
    if (existing) return undefined;
    script = document.createElement("script");
    script.textContent = children;
    if (attrs) for (const [key, value] of Object.entries(attrs)) if (value !== undefined && value !== false) script.setAttribute(key, typeof value === "boolean" ? "" : String(value));
    document.head.appendChild(script);
  }
  return () => { if (script?.parentNode) script.parentNode.removeChild(script); };
}
export const developmentBuild = () => process.env.NODE_ENV !== "production";
import { merge, omit } from "solid-js";
import { Dynamic, createComponent } from "@solidjs/web";
/** link.tsx's `<Dynamic component={asChild} {...linkProps}>`: createLink's component, given the link's props. */
export const AsChild = props => createComponent(Dynamic, merge(() => props.attrs, {
  get component() { return props.component; },
  get children() { return props.children; },
}));
/** A props object without `keys`, its getters kept (Solid's omit). */
export const omitKeys = (props, keys) => omit(props, ...keys);
