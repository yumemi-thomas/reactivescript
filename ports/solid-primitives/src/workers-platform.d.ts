export function connect(bindings: object): typeof import("./contracts/workers/index.js");

export { instantiate as startCreateWorker, instantiate as startCreateWorkerPool, instantiate as startCreateReactiveWorker } from "./instantiate.js";
