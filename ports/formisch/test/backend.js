// A test-controlled backend for the native consumer (app.rx). On the server every request answers at once. In the
// browser a request waits until the page settles it through `window.api`, so the test decides when it lands.
export function save(key, value) {
  const api = globalThis.window?.api;
  if (!api) return Promise.resolve(value);
  api.requests.push(key);
  return new Promise((resolve, reject) => {
    (api.waiting[key] ??= []).push({ resolve: () => resolve(value), reject });
  });
}
