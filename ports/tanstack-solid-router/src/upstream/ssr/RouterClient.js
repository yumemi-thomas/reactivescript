// packages/solid-router/src/ssr/RouterClient.tsx of TanStack Router at 6625031e4a7bd0995710805feda7765b7bf0a403 (@tanstack/solid-router 2.0.0-rc.12): types removed
// and JSX compiled by build.mjs. Do not edit.
import { createComponent as _$createComponent } from "@solidjs/web";
import { hydrate } from "@tanstack/router-core/ssr/client";
import { Await } from "../awaited.js";
import { RouterProvider } from "../RouterProvider.js";
let hydrationPromise;
function RouterClient(props) {
	hydrationPromise ??= hydrate(props.router).finally(() => window.$_TSR.h());
	return _$createComponent(Await, {
		promise: hydrationPromise,
		children: () => _$createComponent(RouterProvider, { get router() {
			return props.router;
		} })
	});
}
export { RouterClient };
