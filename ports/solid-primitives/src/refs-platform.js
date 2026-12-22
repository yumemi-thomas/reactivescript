import { children, createEffect, createMemo, onCleanup } from "solid-js";
import { isServer } from "@solidjs/web";

export function connect({ chain, arrayEquals, nonempty, asElements }) {
  function mergeRefs(...refs) {
    return chain(refs);
  }
  const defaultElementPredicate = isServer
    ? (item) => item != null && typeof item === "object" && "t" in item
    : (item) => item instanceof Element;
  function getResolvedElements(value, predicate) {
    if (predicate(value)) return value;
    if (typeof value === "function" && !value.length) return getResolvedElements(value(), predicate);
    if (Array.isArray(value)) {
      const results = [];
      for (const item of value) {
        const result = getResolvedElements(item, predicate);
        if (result) Array.isArray(result) ? results.push.apply(results, result) : results.push(result);
      }
      return nonempty(results);
    }
    return null;
  }
  function resolveElements(
    fn,
    predicate = defaultElementPredicate,
    serverPredicate = defaultElementPredicate,
  ) {
    const memo = createMemo(() => getResolvedElements(fn(), isServer ? serverPredicate : predicate));
    memo.toArray = () => {
      const value = memo();
      return asElements(value, Array.isArray(value));
    };
    return memo;
  }
  function getFirstChild(value, predicate) {
    if (predicate(value)) return value;
    if (typeof value === "function" && !value.length) return getFirstChild(value(), predicate);
    if (Array.isArray(value)) {
      for (const item of value) {
        const result = getFirstChild(item, predicate);
        if (result) return result;
      }
    }
    return null;
  }
  function resolveFirst(
    fn,
    predicate = defaultElementPredicate,
    serverPredicate = defaultElementPredicate,
  ) {
    const children2 = createMemo(fn);
    return createMemo(() => getFirstChild(children2(), isServer ? serverPredicate : predicate));
  }
  function Refs(props) {
    if (isServer) {
      return props.children;
    }
    const cb = props.ref,
      resolved = children(() => props.children);
    let prev = [];
    createEffect(
      () => resolved.toArray().filter(defaultElementPredicate),
      (els) => {
        if (!arrayEquals(prev, els)) cb(els);
        prev = els;
      },
    );
    onCleanup(() => prev.length && cb([]));
    return resolved;
  }
  function Ref(props) {
    if (isServer) {
      return props.children;
    }
    const cb = props.ref,
      resolved = children(() => props.children);
    let prev;
    createEffect(
      () => resolved.toArray().find(defaultElementPredicate),
      (el) => {
        if (el !== prev) cb(el);
        prev = el;
      },
    );
    onCleanup(() => prev && cb(undefined));
    return resolved;
  }
  return {
    Ref,
    Refs,
    defaultElementPredicate,
    getFirstChild,
    getResolvedElements,
    mergeRefs,
    resolveElements,
    resolveFirst,
  };
}
