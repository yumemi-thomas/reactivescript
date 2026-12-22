// packages/solid-router/src/registryTransfer.ts of TanStack Router at 6625031e4a7bd0995710805feda7765b7bf0a403 (@tanstack/solid-router 2.0.0-rc.12): types removed
// and JSX compiled by build.mjs. Do not edit.
import { isHydratable } from "solid-js";
import { getHydrationWriter, takeHydrationValue } from "@solidjs/web";
const MATCH_KEY_PREFIX = "tsr:";
function serializeMatchTransfer(router) {
  if (router.serverSsr) return;
  const writer = getHydrationWriter();
  if (!writer || !isHydratable()) return;
  for (const match of router.stores.matches.get()) {
    if (match.status === "pending") continue;
    const entry = {
      status: match.status,
      updatedAt: match.updatedAt
    };
    if (match.loaderData !== void 0) entry.loaderData = match.loaderData;
    if (match.error !== void 0) entry.error = match.error;
    if (match._notFound) entry.notFound = true;
    const beforeLoadContext = match.__beforeLoadContext;
    if (beforeLoadContext !== void 0)
      entry.beforeLoadContext = beforeLoadContext;
    if (match.ssr !== void 0) entry.ssr = match.ssr;
    writer.write(MATCH_KEY_PREFIX + match.id, entry);
  }
}
function primeRouterFromRegistry(router) {
  if (router.stores.matches.get().length > 0) return false;
  const matches = router.matchRoutes(router.latestLocation);
  if (matches.length === 0) return false;
  const primed = [];
  for (const match of matches) {
    const taken = takeHydrationValue(
      MATCH_KEY_PREFIX + match.id
    );
    if (taken?.status !== "resolved") return false;
    const entry = taken.value;
    if (!entry || typeof entry.status !== "string") return false;
    primed.push(applyTransferredMatch(match, entry));
  }
  router._committed = primed;
  router.batch(() => {
    router.stores.setMatches(primed);
    router.stores.status.set("idle");
    router.stores.resolvedLocation.set(router.stores.location.get());
  });
  return true;
}
function applyTransferredMatch(match, entry) {
  const next = {
    ...match,
    status: entry.status,
    updatedAt: entry.updatedAt,
    error: entry.error,
    invalid: false,
    isFetching: false,
    preload: false,
    _notFound: entry.notFound
  };
  if ("loaderData" in entry) next.loaderData = entry.loaderData;
  if ("beforeLoadContext" in entry) {
    ;
    next.__beforeLoadContext = entry.beforeLoadContext;
    next.context = {
      ...next.context,
      ...entry.beforeLoadContext
    };
  }
  if ("ssr" in entry) next.ssr = entry.ssr;
  return next;
}
export {
  MATCH_KEY_PREFIX,
  primeRouterFromRegistry,
  serializeMatchTransfer
};
