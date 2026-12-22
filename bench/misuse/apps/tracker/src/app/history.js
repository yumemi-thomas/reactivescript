// The page's history: the request's URL on the server, the page's in the browser.
import { createBrowserHistory, createMemoryHistory } from "@tanstack/history";
import { getRequestEvent } from "@solidjs/web";

export function pageHistory() {
  if (typeof window !== "undefined") return createBrowserHistory();
  const url = new URL(getRequestEvent()?.request.url ?? "http://localhost/");
  return createMemoryHistory({ initialEntries: [url.pathname + url.search] });
}
