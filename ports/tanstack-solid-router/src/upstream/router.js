// packages/solid-router/src/router.ts of TanStack Router at 6625031e4a7bd0995710805feda7765b7bf0a403 (@tanstack/solid-router 2.0.0-rc.12): types removed
// and JSX compiled by build.mjs. Do not edit.
import * as Solid from "solid-js";
import { RouterCore } from "@tanstack/router-core";
import { isServer } from "@tanstack/router-core/isServer";
import { getStoreFactory } from "./routerStores.js";
import { primeRouterFromRegistry } from "./registryTransfer.js";
import { noteRequest, releaseRequest } from "./observe.js";
const createRouter = (options) => {
  return new Router(options);
};
class Router extends RouterCore {
  constructor(options) {
    super(options, getStoreFactory);
    if (!(isServer ?? this.isServer)) {
      primeRouterFromRegistry(this);
      if (Solid.OBSERVE !== void 0) {
        const commitLocation = this.commitLocation;
        this.commitLocation = (opts) => {
          noteRequest(this);
          const committed = commitLocation(opts);
          releaseRequest(this);
          return committed;
        };
      }
    }
  }
}
export {
  Router,
  createRouter
};
