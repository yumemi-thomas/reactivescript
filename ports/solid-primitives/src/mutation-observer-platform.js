import { createOwner, onCleanup, onSettled } from "solid-js";
import { isServer } from "@solidjs/web";

export function connect({ access, asArray, registration, optionsFor }) {
  function createMutationObserver(initial, b, c) {
    let defaultOptions, callback;
    const isSupported = !isServer;
    if (typeof b === "function") {
      defaultOptions = {};
      callback = b;
    } else {
      defaultOptions = b;
      callback = c;
    }
    const instance = isSupported ? new MutationObserver(callback) : undefined;
    const add = (el, options) => instance?.observe(el, optionsFor(options, defaultOptions));
    const start = () => {
      if (!isSupported) return;
      asArray(access(initial)).forEach((item) => {
        add(...registration(item, item instanceof Node, defaultOptions));
      });
    };
    const stop = () => instance?.disconnect();
    if (isSupported) {
      onSettled(start);
      onCleanup(stop);
    } else {
      createOwner();
    }
    return [
      add,
      {
        start,
        stop,
        instance,
        isSupported,
      },
    ];
  }
  const mutationObserver = (options, callback) => {
    const [add] = createMutationObserver([], callback);
    return (target) => add(target, options);
  };
  return {
    createMutationObserver,
    mutationObserver,
  };
}
