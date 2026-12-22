// packages/solid-router/src/ssr/defaultRenderHandler.tsx of TanStack Router at 6625031e4a7bd0995710805feda7765b7bf0a403 (@tanstack/solid-router 2.0.0-rc.12): types removed
// and JSX compiled by build.mjs. Do not edit.
import { createComponent as _$createComponent } from "@solidjs/web";
import { defineHandlerCallback } from "@tanstack/router-core/ssr/server";
import { RouterServer } from "./RouterServer.js";
import { renderRouterToString } from "./renderRouterToString.js";
const defaultRenderHandler = defineHandlerCallback(({ router, responseHeaders }) => renderRouterToString({
	router,
	responseHeaders,
	children: () => _$createComponent(RouterServer, { router })
}));
export { defaultRenderHandler };
