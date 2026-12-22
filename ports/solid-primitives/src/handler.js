// A synchronous callback, including on the server. Never invoke it during setup.
export const handler = callback => callback;
// Pass the continuation explicitly so asynchronous completion can resume the same handler.
export function recurring(callback) {
  const run = () => callback(run);
  return run;
}
