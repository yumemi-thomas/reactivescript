// packages/solid-router/src/renderRouteNotFound.tsx of TanStack Router at 6625031e4a7bd0995710805feda7765b7bf0a403 (@tanstack/solid-router 2.0.0-rc.12): types removed
// and JSX compiled by build.mjs. Do not edit.
import { createComponent as _$createComponent } from "@solidjs/web";
import { DefaultGlobalNotFound } from "./not-found.js";
import { renderInNonRouteComponentContext } from "./nonRouteComponentContext.js";
function renderRouteNotFound(router, route, data) {
	if (process.env.NODE_ENV !== "production") {
		if (!route.options.notFoundComponent) {
			if (router.options.defaultNotFoundComponent) {
				const DefaultNotFoundComponent = router.options.defaultNotFoundComponent;
				return renderInNonRouteComponentContext(() => _$createComponent(DefaultNotFoundComponent, data), "notFoundComponent");
			}
			console.warn(`Warning: A notFoundError was encountered on the route with ID "${route.id}", but a notFoundComponent option was not configured, nor was a router level defaultNotFoundComponent configured. Consider configuring at least one of these to avoid TanStack Router's overly generic defaultNotFoundComponent (<p>Not Found</p>)`);
			return _$createComponent(DefaultGlobalNotFound, {});
		}
		const NotFoundComponent = route.options.notFoundComponent;
		return renderInNonRouteComponentContext(() => _$createComponent(NotFoundComponent, data), "notFoundComponent");
	}
	if (!route.options.notFoundComponent) {
		if (router.options.defaultNotFoundComponent) {
			return _$createComponent(router.options.defaultNotFoundComponent, data);
		}
		return _$createComponent(DefaultGlobalNotFound, {});
	}
	return _$createComponent(route.options.notFoundComponent, data);
}
export { renderRouteNotFound };
