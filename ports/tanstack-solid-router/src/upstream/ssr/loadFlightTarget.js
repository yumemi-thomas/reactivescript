// packages/solid-router/src/ssr/loadFlightTarget.ts of TanStack Router at 6625031e4a7bd0995710805feda7765b7bf0a403 (@tanstack/solid-router 2.0.0-rc.12): types removed
// and JSX compiled by build.mjs. Do not edit.
import { provideRequestEvent } from "@solidjs/web/storage";
import { createMemoryHistory } from "@tanstack/history";
async function loadFlightTarget(options) {
  const href = options.href ?? options.outcome.targetUrl;
  if (!href) {
    return void 0;
  }
  const url = new URL(href);
  const request = new Request(url, {
    headers: options.outcome.foldedHeaders,
    signal: options.outcome.request.signal
  });
  const flightEvent = {
    ...options.event,
    locals: { ...options.event.locals },
    request
  };
  options.router.update({
    history: createMemoryHistory({
      initialEntries: [url.pathname + url.search + url.hash]
    }),
    origin: url.origin
  });
  return await provideRequestEvent(flightEvent, async () => {
    try {
      await options.router.load({ _signal: request.signal });
      return await options.collect(options.router);
    } catch (error) {
      console.error(
        "Error collecting flight data for the mutation target",
        error
      );
      return void 0;
    }
  });
}
export {
  loadFlightTarget
};
