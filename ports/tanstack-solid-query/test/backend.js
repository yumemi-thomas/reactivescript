// A test-controlled backend for the native consumer (app.rx). On the server
// every request answers at once. In the browser a request waits until the page
// settles it through `window.api`, so the test picks the order responses land in.
export function request(key, value) {
  const api = globalThis.window?.api;
  if (!api) return Promise.resolve(value);
  api.requests.push(key);
  return new Promise((resolve, reject) => {
    (api.waiting[key] ??= []).push({ resolve: () => resolve(value), reject });
  });
}

// Hands the page the client its observers live on (browser only).
export function expose(client) {
  const api = globalThis.window?.api;
  if (api) api.client = client;
}

// RX has no `new` expression in this checkout, so the consumer constructs its
// client (this package's QueryClient class, passed in) here. See README, gaps.
export function construct(Class, config) {
  return new Class(config);
}

// Mutation callbacks may perform IO. Keep a separate command from the pure reads.
export async function saveName(next) {
  const name = await request("rename:" + next, next);
  if (globalThis.window?.api) window.api.savedName = name;
  return name;
}
