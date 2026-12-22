import { For, createEffect, createSignal, onCleanup } from "solid-js";
import { isServer, Dynamic, ssrElement } from "@solidjs/web";

function prefixSum(length, height) {
  const sums = new Float64Array(length + 1);
  for (let i = 0; i < length; i++) sums[i + 1] = sums[i] + height(i);
  return sums;
}

export const offsets = (first, end, at) =>
  Array.from({ length: Math.max(0, Math.ceil(end - first)) }, (_, i) => at(first + i));

export function measurements(shouldMeasure) {
  const [version, setVersion] = createSignal(0, { ownedWrite: true });
  const [offset, setOffset] = createSignal(0, { ownedWrite: true });
  const measured = new Map();
  const observed = new Map();
  let observer;
  let scroller = null;
  const indexOf = (el) => {
    const explicit = observed.get(el);
    if (explicit !== undefined) return explicit;
    const attr = el.getAttribute("data-index");
    return attr === null ? NaN : Number(attr);
  };
  const commit = (updates) => {
    let changed = false;
    for (const [index, height] of updates) {
      const prev = measured.get(index);
      if (shouldMeasure(index, height, prev)) {
        measured.set(index, height);
        changed = true;
      }
    }
    if (changed) setVersion((v) => v + 1);
  };
  const unmeasureElement = (el) => {
    if (!el) return;
    observed.delete(el);
    observer?.unobserve(el);
  };
  const measureElement = (el, index) => {
    if (isServer || !el) return;
    observed.set(el, index);
    if (!observer && typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver((entries) => {
        const updates = [];
        for (const entry of entries) {
          const target = entry.target;
          if (!target.isConnected) {
            unmeasureElement(target);
            continue;
          }
          const height = entry.borderBoxSize?.[0]?.blockSize ?? entry.contentRect.height;
          updates.push([indexOf(target), height]);
        }
        commit(updates);
      });
    }
    observer?.observe(el);
    commit([[indexOf(el), el.getBoundingClientRect().height]]);
  };
  const resetMeasurements = () => {
    measured.clear();
    const updates = [];
    for (const el of observed.keys()) updates.push([indexOf(el), el.getBoundingClientRect().height]);
    setVersion((v) => v + 1);
    commit(updates);
  };
  onCleanup(() => {
    observer?.disconnect();
    observer = undefined;
    observed.clear();
    scroller = null;
  });
  return {
    offset, measureElement, unmeasureElement, resetMeasurements,
    height: index => measured.get(index),
    prefix(length, height) {
      version();
      for (const key of measured.keys()) if (key >= length) measured.delete(key);
      return prefixSum(length, height);
    },
    scroll(top, el = scroller) {
      if (el) el.scrollTop = top;
      setOffset(top);
    },
    onScroll(event) {
      const target = event.target;
      if (target?.scrollTop !== undefined) {
        scroller = target;
        setOffset(target.scrollTop);
      }
    },
  };
}

export function component(factory) {
  const createVirtualList = options => factory(options)();
  function div(props) {
    return isServer
      ? ssrElement("div", props, undefined, false)
      : Dynamic(Object.defineProperty(props, "component", { value: "div", enumerable: true }));
  }
  function VirtualList(props) {
    const [view, onScroll, { measureElement, unmeasureElement }] = createVirtualList({
      items: () => props.each,
      rootHeight: () => props.rootHeight,
      rowHeight: () => props.rowHeight,
      estimatedRowHeight: () => props.estimatedRowHeight,
      overscanCount: () => props.overscanCount || 1,
    });
    function row(item, i) {
      if (props.estimatedRowHeight === undefined) return props.children(item, i);
      let element;
      const index = () => view().firstIndex + i;
      onCleanup(() => unmeasureElement(element));
      createEffect(index, (n) => measureElement(element, n));
      return div({
        ref: (el) => {
          element = el;
        },
        get "data-index"() {
          return index();
        },
        get children() {
          return props.children(item, i);
        },
      });
    }
    return div({
      onScroll,
      get style() {
        return { overflow: "auto", height: props.rootHeight + "px" };
      },
      get children() {
        return div({
          get style() {
            return { position: "relative", width: "100%", height: view().containerHeight + "px" };
          },
          get children() {
            return div({
              get class() {
                return props.class;
              },
              get style() {
                return { position: "absolute", top: view().viewerTop + "px" };
              },
              get children() {
                return For({
                  keyed: false,
                  get each() {
                    return view().visibleItems;
                  },
                  get fallback() {
                    return props.fallback;
                  },
                  children: row,
                });
              },
            });
          },
        });
      },
    });
  }
  return VirtualList;
}
