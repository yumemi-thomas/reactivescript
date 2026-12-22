import { createSignal, createMemo, createRenderEffect, untrack, $TRACK } from "solid-js";
import { isServer } from "@solidjs/web";

export function connect({ noop, initialElements, removeImmediately, preserveIndex }) {
  const noopTransition = (_el, done) => done();
  const VERSION_SIGNAL_OPTS = { equals: false, ownedWrite: true };
  function createSwitchTransition(source, options) {
    const initSource = untrack(source);
    const initReturned = initialElements(initSource);
    if (isServer) {
      return () => initReturned;
    }
    const { onEnter = noopTransition, onExit = noopTransition } = options;
    let currentList = options.appear ? [] : initReturned.slice();
    const [listVersion, bumpVersion] = createSignal(0, VERSION_SIGNAL_OPTS);
    function updateList(fn) {
      currentList = fn(currentList);
      bumpVersion((v) => v + 1);
    }
    let next;
    let isExiting = false;
    let prevEl = options.appear ? undefined : initSource;
    function exitTransition(el, after) {
      if (!el) return after && after();
      isExiting = true;
      onExit(el, () => {
        isExiting = false;
        updateList((p) => p.filter((e) => e !== el));
        after && after();
      });
    }
    function enterTransition(after) {
      const el = next;
      if (!el) return after && after();
      next = undefined;
      updateList((p) => [el, ...p]);
      onEnter(el, after ?? noop);
    }
    const triggerTransitions =
      options.mode === "out-in"
        ? // exit -> enter
          (prev) => isExiting || exitTransition(prev, enterTransition)
        : options.mode === "in-out"
          ? // enter -> exit
            (prev) => enterTransition(() => exitTransition(prev))
          : // exit & enter
            (prev) => {
              exitTransition(prev);
              enterTransition();
            };
    createRenderEffect(
      () => source(),
      (el) => {
        if (el !== prevEl) {
          next = el;
          const prev = prevEl;
          prevEl = el;
          triggerTransitions(prev);
        }
      },
    );
    return () => {
      listVersion();
      return currentList;
    };
  }
  function createListTransition(source, options) {
    const initSource = untrack(source);
    if (isServer) {
      const copy = initSource.slice();
      return () => copy;
    }
    const { onChange } = options;
    let prevSet = new Set(options.appear ? undefined : initSource);
    const exiting = new WeakSet();
    const pendingRemovals = [];
    const [removeVersion, setRemoveVersion] = createSignal(0, VERSION_SIGNAL_OPTS);
    const finishRemoved = removeImmediately(options)
      ? noop
      : (els) => {
          pendingRemovals.push(...els);
          for (const el of els) exiting.delete(el);
          setRemoveVersion((v) => v + 1);
        };
    const handleRemoved = removeImmediately(options)
      ? noop
      : preserveIndex(options)
        ? (els, el, i) => els.splice(i, 0, el)
        : (els, el) => els.push(el);
    return createMemo((prev = options.appear ? [] : initSource.slice()) => {
      removeVersion();
      const sourceList = source();
      sourceList[$TRACK];
      if (pendingRemovals.length) {
        const toRemove = pendingRemovals.splice(0);
        const next = prev.filter((e) => !toRemove.includes(e));
        untrack(() => onChange({ list: next, added: [], removed: [], unchanged: next, finishRemoved }));
        return next;
      }
      return untrack(() => {
        const nextSet = new Set(sourceList);
        const next = sourceList.slice();
        const added = [];
        const removed = [];
        const unchanged = [];
        for (const el of sourceList) {
          (prevSet.has(el) ? unchanged : added).push(el);
        }
        let nothingChanged = !added.length;
        for (let i = 0; i < prev.length; i++) {
          const el = prev[i];
          if (!nextSet.has(el)) {
            if (!exiting.has(el)) {
              removed.push(el);
              exiting.add(el);
            }
            handleRemoved(next, el, i);
          }
          if (nothingChanged && el !== next[i]) nothingChanged = false;
        }
        if (!removed.length && nothingChanged) return prev;
        onChange({ list: next, added, removed, unchanged, finishRemoved });
        prevSet = nextSet;
        return next;
      });
    });
  }
  return {
    createListTransition,
    createSwitchTransition,
  };
}
