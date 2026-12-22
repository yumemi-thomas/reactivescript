// packages/solid-router/src/ssr/RouterServer.tsx of TanStack Router at 6625031e4a7bd0995710805feda7765b7bf0a403 (@tanstack/solid-router 2.0.0-rc.12): types removed
// and JSX compiled by build.mjs. Do not edit.
import { createComponent as _$createComponent } from "@solidjs/web";
import { RouterProvider } from "../RouterProvider.js";
function RouterServer(props) {
	return _$createComponent(RouterProvider, { get router() {
		return props.router;
	} });
}
export { RouterServer };
