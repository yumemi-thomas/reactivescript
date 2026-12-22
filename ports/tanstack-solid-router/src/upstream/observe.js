// packages/solid-router/src/observe.ts of TanStack Router at 6625031e4a7bd0995710805feda7765b7bf0a403 (@tanstack/solid-router 2.0.0-rc.12): types removed
// and JSX compiled by build.mjs. Do not edit.
import * as Solid from "solid-js";
const requests = /* @__PURE__ */ new WeakMap();
const held = /* @__PURE__ */ new WeakSet();
function noteRequest(router) {
  const observe = Solid.OBSERVE;
  if (observe === void 0) return;
  held.delete(router);
  requests.set(router, {
    at: performance.now(),
    interaction: observe.attribution.currentOrigin()
  });
}
function holdRequest(router) {
  if (requests.has(router)) held.add(router);
}
function releaseRequest(router) {
  if (!held.has(router)) requests.delete(router);
}
function dropRequest(router) {
  held.delete(router);
  requests.delete(router);
}
function takeRequest(router) {
  const request = requests.get(router);
  dropRequest(router);
  return request;
}
function describeRoute(router, pathname) {
  const [, rawParams, route] = router.getMatchedRoutes(pathname);
  if (!route || route.path !== "/" && rawParams["**"])
    return { name: pathname };
  const { "**": _, ...params } = rawParams;
  return Object.keys(params).length ? { name: route.fullPath, params } : { name: route.fullPath };
}
function describeNavigation(router, request, from, hops) {
  const to = router.latestLocation;
  if (!from || from.href === to.href && !hops.length) return;
  const destinations = [...hops.map((hop) => hop.location), to];
  return destinations.map((location, index) => {
    const ref = {
      kind: "navigation",
      ...describeRoute(router, location.pathname),
      to: location.href
    };
    if (index) {
      ref.redirect = index;
      ref.at = hops[index - 1].at;
    } else {
      ref.from = from.href;
      ref.at = request.at;
      ref.interaction = request.interaction;
    }
    return ref;
  });
}
function describeInitial(router, location) {
  return {
    kind: "navigation",
    initial: true,
    get to() {
      return location().href;
    },
    get name() {
      return describeRoute(router, location().pathname).name;
    },
    get params() {
      return describeRoute(router, location().pathname).params;
    }
  };
}
export {
  describeInitial,
  describeNavigation,
  dropRequest,
  holdRequest,
  noteRequest,
  releaseRequest,
  takeRequest
};
