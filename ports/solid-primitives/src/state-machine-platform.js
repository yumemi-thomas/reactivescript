import { createMemo, createSignal, untrack } from "solid-js";

export function connect({ INTERNAL_OPTIONS, sameState, initialPayload, canTransition }) {
  const STATE_OPTIONS = { ...INTERNAL_OPTIONS, equals: (a, b) => sameState(a, b) };
  function createMachine(options) {
    const { states, initial } = options,
      to = (type, value) => {
        setPayload({ type, value, to });
      },
      [payload, setPayload] = createSignal(
        initialPayload(initial, to, typeof initial === "object"),
        STATE_OPTIONS,
      );
    for (const key of Object.keys(states)) {
      to[key] = (input) => to(key, input);
    }
    const memo = createMemo(() => {
      let type = payload().type;
      let value = payload().value;
      let pendingType;
      let pendingValue;
      const next = (nextType, nextValue) => {
        if (canTransition(nextType, type)) {
          pendingType = nextType;
          pendingValue = nextValue;
        }
      };
      for (const key of Object.keys(states)) {
        next[key] = (input) => next(key, input);
      }
      while (true) {
        pendingType = undefined;
        value = untrack(() => states[type](value, next));
        if (pendingType === undefined) break;
        type = pendingType;
        value = pendingValue;
      }
      return { type, value, to };
    });
    Object.defineProperties(memo, {
      type: { get: () => memo().type },
      value: { get: () => memo().value },
      to: { value: to },
    });
    return memo;
  }
  return {
    createMachine,
  };
}

export { instantiate as startCreateMachine } from "./instantiate.js";
