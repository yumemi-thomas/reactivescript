import { createEffect, createRoot, createStore, deep, onCleanup } from "solid-js";

export function connect({ outputMessage, inputMessage }) {
  // worker-scope
  function workerScope(setup) {
    const ctx = self;
    return new Promise((resolve) => {
      const onInit = ({ data }) => {
        if (data.type !== "init") return;
        ctx.removeEventListener("message", onInit);
        createRoot(() => {
          const [inputs, _setInputs] = createStore(data.inputs);
          const [outputs, _setOutputs] = createStore(data.outputs);
          const onInput = ({ data: msg }) => {
            if (inputMessage(msg)) {
              _setInputs((s) => {
                s[msg.key] = msg.value;
              });
            }
          };
          ctx.addEventListener("message", onInput);
          onCleanup(() => ctx.removeEventListener("message", onInput));
          createEffect(
            () => deep(outputs),
            (snapshot) => ctx.postMessage(outputMessage(snapshot)),
            { defer: true },
          );
          const scope = { inputs, setOutputs: _setOutputs };
          if (setup) setup(scope);
          resolve(scope);
        });
      };
      ctx.addEventListener("message", onInit);
    });
  }
  return {
    workerScope,
  };
}
