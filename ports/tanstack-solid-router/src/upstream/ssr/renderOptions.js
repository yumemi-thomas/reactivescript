// packages/solid-router/src/ssr/renderOptions.ts of TanStack Router at 6625031e4a7bd0995710805feda7765b7bf0a403 (@tanstack/solid-router 2.0.0-rc.12): types removed
// and JSX compiled by build.mjs. Do not edit.
import { makeSsrSerovalPlugin } from "@tanstack/router-core/ssr/server";
import clientAssetsManifest from "./clientAssetsManifest.js";
const pluginCache = /* @__PURE__ */ new WeakMap();
function getPlugin(adapter) {
  let plugin = pluginCache.get(adapter);
  if (!plugin) {
    plugin = makeSsrSerovalPlugin(adapter);
    pluginCache.set(adapter, plugin);
  }
  return plugin;
}
function getSolidRenderOptions(router, manifest) {
  return {
    nonce: router.options.ssr?.nonce,
    // `plugins` is honoured by Solid's server runtime but absent from its
    // public option type.
    plugins: router.options.serializationAdapters?.map(getPlugin),
    // Prefer the bundler-provided client-assets bridge (module-keyed, the
    // shape Solid resolves lazy() assets from); the router's route-keyed
    // manifest is a last resort that cannot answer lazy module lookups.
    manifest: manifest ?? clientAssetsManifest ?? router.ssr?.manifest
  };
}
export {
  getSolidRenderOptions
};
