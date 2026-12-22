// packages/solid-router/src/ssr/renderRouterToString.tsx of TanStack Router at 6625031e4a7bd0995710805feda7765b7bf0a403 (@tanstack/solid-router 2.0.0-rc.12): types removed
// and JSX compiled by build.mjs. Do not edit.
import * as Solid from "@solidjs/web";
import { renderSsrHtmlResponse } from "@tanstack/router-core/ssr/server";
import { getSolidRenderOptions } from "./renderOptions.js";
const renderRouterToString = async ({ router, responseHeaders, children, manifest }) => {
	return renderSsrHtmlResponse({
		router,
		responseHeaders,
		render: () => Solid.renderToString(children, getSolidRenderOptions(router, manifest))
	});
};
export { renderRouterToString };
