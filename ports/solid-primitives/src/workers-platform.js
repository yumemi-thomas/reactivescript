import { createMemo, onCleanup, createEffect, createSignal, createStore, deep } from "solid-js";
import { isServer } from "@solidjs/web";

export function connect({ nextWorker, outputMessage }) {
  // utils
  let RPC = 1;
  function setup(ctx, rpcMethods, callbacks) {
    const controllers = new Map();
    const handler = ({ data }) => {
      const id = data.id;
      if (data.type !== RPC || id == null) return;
      if (data.cancel) {
        controllers.get(id)?.abort();
        controllers.delete(id);
        return;
      }
      if (data.method) {
        const method = rpcMethods[data.method];
        if (method == null) {
          ctx.postMessage({ id, type: RPC, error: "NO_SUCH_METHOD" });
        } else {
          const controller = new AbortController();
          controllers.set(id, controller);
          const post = (result, error) => {
            if (!controllers.has(id)) return;
            controllers.delete(id);
            ctx.postMessage({ id, type: RPC, result, error });
          };
          Promise.resolve()
            .then(() => method.apply(null, [...data.params, controller.signal]))
            .then((result) => post(result))
            .catch((err) => post(undefined, `${err}`));
        }
      } else {
        const cb = callbacks.get(id);
        if (!cb) return;
        if (data.error) {
          cb[1](Error(data.error));
        } else {
          cb[0](data.result);
        }
        callbacks.delete(id);
      }
    };
    ctx.addEventListener("message", handler);
    return () => ctx.removeEventListener("message", handler);
  }
  function buildWorkerCode(fns, exports) {
    const exportObj = `__xpo${Math.random().toString(36).substring(2)}__`;
    let code = `var ${exportObj}={};
  `;
    for (const name of Object.keys(fns)) {
      exports.add(name);
      code += `${exportObj}[${JSON.stringify(name)}]=(${Function.prototype.toString.call(fns[name])});
  `;
    }
    code += `var RPC=${RPC};
  `;
    code += `(${Function.prototype.toString.call(setup)})(self,${exportObj},{});
  `;
    return code;
  }

  // reactive-worker
  function createReactiveWorker(url, schema) {
    const [inputs, setInputs] = createStore(schema.inputs);
    const [outputs, _setOutputs] = createStore(schema.outputs);
    const [error, _setError] = createSignal(null);
    if (!isServer) {
      const worker = new Worker(url, { type: "module" });
      worker.postMessage({
        type: "init",
        inputs: { ...schema.inputs },
        outputs: { ...schema.outputs },
      });
      for (const key of Object.keys(schema.inputs)) {
        createEffect(
          () => deep(inputs[key]),
          (value) => worker.postMessage({ type: "input", key, value }),
          { defer: true },
        );
      }
      const onMessage = ({ data }) => {
        if (outputMessage(data)) {
          _setOutputs((s) => Object.assign(s, data.snapshot));
        }
      };
      worker.addEventListener("message", onMessage);
      worker.addEventListener("error", (ev) => _setError(ev));
      onCleanup(() => {
        worker.removeEventListener("message", onMessage);
        worker.terminate();
      });
    }
    return { inputs, setInputs, outputs, error };
  }

  function createWorker(fns, options = {}) {
    if (isServer) {
      return [new EventTarget(), () => {}, () => {}, new Set()];
    }
    const exports = new Set();
    const code = buildWorkerCode(fns, exports);
    const url = URL.createObjectURL(new Blob([code], { type: "text/javascript" }));
    const worker = new Worker(url, options);
    const callbacks = new Map();
    let counter = 0;
    let terminated = false;
    const terminate = () => {
      if (terminated) return;
      terminated = true;
      URL.revokeObjectURL(url);
      worker.terminate();
    };
    let stopListener = null;
    const start = () => {
      stopListener?.();
      stopListener = setup(worker, {}, callbacks);
    };
    const stop = () => {
      stopListener?.();
      stopListener = null;
      terminate();
    };
    const call = (method, params) => {
      const id = `rpc${counter++}`;
      const promise = new Promise((resolve, reject) => {
        callbacks.set(id, [resolve, reject]);
        worker.postMessage({ type: RPC, id, method, params });
      });
      const abort = () => {
        const cb = callbacks.get(id);
        if (!cb) return;
        callbacks.delete(id);
        worker.postMessage({ type: RPC, id, cancel: true });
        cb[1](Object.assign(new Error("Worker call aborted"), { name: "AbortError" }));
      };
      return Object.assign(promise, { abort });
    };
    const proxy = worker;
    for (const name of exports) {
      proxy[name] = (...args) => call(name, args);
    }
    start();
    onCleanup(terminate);
    return [proxy, start, stop, exports];
  }
  function createWorkerPool(concurrency = 1, fns, options = {}) {
    if (isServer) {
      return [new EventTarget(), () => {}, () => {}];
    }
    let current = -1;
    let workers = [];
    const start = () => {
      if (workers.length > 0) return;
      current = -1;
      for (let i = 0; i < concurrency; i++) {
        workers.push(createWorker(fns, options));
      }
    };
    const stop = () => {
      workers.forEach((w) => w[2]());
      workers = [];
      current = -1;
    };
    start();
    const proxy = new Proxy(
      {},
      {
        get(_, method) {
          current = nextWorker(current, workers.length);
          const idx = current;
          return (...args) => workers[idx][0][method](...args);
        },
      },
    );
    return [proxy, start, stop];
  }
  function createWorkerQuery(fn) {
    if (isServer) return () => undefined;
    let abort;
    return createMemo(async () => {
      abort?.();
      const p = fn();
      abort = typeof p.abort === "function" ? p.abort : undefined;
      return p;
    });
  }
  return {
    createReactiveWorker,
    createWorker,
    createWorkerPool,
    createWorkerQuery,
  };
}

export {
  instantiate as startCreateWorker,
  instantiate as startCreateWorkerPool,
  instantiate as startCreateReactiveWorker,
} from "./instantiate.js";
