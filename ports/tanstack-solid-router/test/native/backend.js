// The native consumer's backend and history. `globalThis.__requests` records each call of `request`. In the browser a
// request is also sent to the page's server (`/__api/<key>`, which test/native.mjs records) and answers once that
// returns, so the probes count what reached the network apart from calls (a run that Solid's hydration traces with
// `fetch` mocked would be a call and no request). On the server it answers after a timer. The probes tell that
// hydration adopted the server's loader data (no request until a navigation or an invalidation asks). The history is
// the request's URL on the server (memory) and the page's on the client.
import { createBrowserHistory, createMemoryHistory } from "@tanstack/history";
import { getRequestEvent } from "@solidjs/web";

const posts = { 1: "first post", 2: "second post", 3: "third post" };

export function request(key) {
  (globalThis.__requests ??= []).push(key);
  const [what, arg] = key.split(":");
  const value = what === "posts" ? Object.keys(posts).map(id => ({ id, title: posts[id] })).filter(p => !arg || p.title.includes(arg))
    : what === "post" ? posts[arg] ?? null : null;
  if (typeof window !== "undefined") return fetch("/__api/" + encodeURIComponent(key)).then(() => value);
  return new Promise(resolve => setTimeout(() => resolve(value), 5));
}

export function pageHistory() {
  if (typeof window !== "undefined") return createBrowserHistory();
  const url = new URL(getRequestEvent()?.request.url ?? "http://localhost/");
  return createMemoryHistory({ initialEntries: [url.pathname + url.search] });
}
