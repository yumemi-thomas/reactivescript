import { createComponent, createContext, createProjection, useContext, DEV } from "solid-js";
import { isServer } from "@solidjs/web";

export const half = dimension => dimension >> 1;
const DragCtx = createContext();

function selector(read) {
  let previous;
  const flags = createProjection(state => {
    const id = read()?.id;
    if (previous != null && id !== previous) delete state[previous];
    if (id != null) state[id] = true;
    previous = id;
  }, {});
  return id => !!flags[id];
}

export function provideDrag(value) {
  // The projections take hydration ids in the browser; the server makes them too, or every later key misses.
  const ctx = { ...value, isActive: selector(value.active), isOver: selector(value.over) };
  if (isServer) return props => props.children;
  return props => createComponent(DragCtx, {
    value: ctx,
    get children() { return props.children; },
  });
}

export function dragContext(warn) {
  if (isServer) return;
  let ctx;
  try { ctx = useContext(DragCtx); } catch { /* standalone */ }
  if (DEV && warn && !ctx) {
    console.warn(
        "[@solid-primitives/drag-drop] createDroppable/createSortable was used without a createDragContext ancestor \u2014 isOver/active will stay false/null. Wrap it in the <Provider> returned by createDragContext().",
    );
  }
  return ctx;
}

export function targets() {
  const entries = new Map();
  let rects = [];
  return {
    add(item, accept) { entries.set(item.id, { item, accept }); },
    remove(id) { entries.delete(id); },
    get: id => entries.get(id),
    rects: () => rects,
    measure(active) {
      rects = [];
      for (const [id, { item }] of entries) {
        if (id !== active) rects.push({ id, rect: item.element.getBoundingClientRect() });
      }
    },
  };
}

export const scrollPosition = () => ({ x: window.scrollX, y: window.scrollY });
export const viewportSize = () => ({ x: window.innerWidth, y: window.innerHeight });
export const scrollWindow = point => window.scrollBy(point.x, point.y);

function listen(target, handlers) {
  for (const [name, fn] of Object.entries(handlers)) target.addEventListener(name, fn);
  return () => {
    for (const [name, fn] of Object.entries(handlers)) target.removeEventListener(name, fn);
  };
}

export function trackDrag(move, end, refresh) {
  let frame, latest, pending = false;
  const stop = listen(document, {
    pointermove(event) {
      latest = { x: event.clientX, y: event.clientY };
      if (pending) return;
      pending = true;
      frame = requestAnimationFrame(() => {
        pending = false;
        move(latest, true);
      });
    },
    pointerup: () => end(false),
    pointercancel: () => end(true),
    keydown(event) { if (event.key === "Escape") end(true); },
  });
  document.addEventListener("scroll", refresh, { passive: true, capture: true });
  return () => {
    stop();
    if (pending) cancelAnimationFrame(frame);
    document.removeEventListener("scroll", refresh, true);
  };
}

export function trackPointer(move, end) {
  const finish = event => { stop(); end(event); };
  const stop = listen(document, { pointermove: move, pointerup: finish, pointercancel: finish });
  return stop;
}

export function bindDrag(el, respond, onStart) {
  if (isServer) return () => {};
  let stop;
  const dispose = listen(el, {
    pointerdown(event) {
      if (!respond(event)) return;
      stop?.();
      stop = trackPointer(respond, respond);
      onStart?.(event);
    },
  });
  return () => { dispose(); stop?.(); };
}

export function bindPointerDrop(el, respond) {
  if (isServer) return () => {};
  return listen(el, { pointerenter: respond, pointerleave: respond, pointerup: respond });
}

export function listenDrag(el, down, key) {
  return listen(el, { pointerdown: e => down(el, e), keydown: e => key(el, e) });
}

export function decorate(el, enabled, style, classes) {
  if (style) for (const [key, value] of Object.entries(style)) el.style[key] = enabled ? value : "";
  if (classes) for (const name of classes.split(" ")) {
    if (name) el.classList[enabled ? "add" : "remove"](name);
  }
}

export function markAsDraggable(el) {
  if (!el.hasAttribute("tabindex")) el.tabIndex = 0;
  if (!el.hasAttribute("role")) el.setAttribute("role", "button");
  if (!el.hasAttribute("aria-roledescription")) el.setAttribute("aria-roledescription", "draggable");
}

export function rejectDrop(event) {
  if (event.dataTransfer) event.dataTransfer.dropEffect = "none";
}
export function listenDrop(element, respond) {
  if (isServer) return () => {};
  const names = ["dragenter", "dragleave", "dragover", "drop"];
  for (const name of names) element.addEventListener(name, respond);
  return () => {
    for (const name of names) element.removeEventListener(name, respond);
  };
}
export { listenDrop as bindDrop };
