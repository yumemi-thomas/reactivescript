// packages/solid-router/src/nonRouteComponentContext.tsx of TanStack Router at 6625031e4a7bd0995710805feda7765b7bf0a403 (@tanstack/solid-router 2.0.0-rc.12): types removed
// and JSX compiled by build.mjs. Do not edit.
import { createComponent as _$createComponent } from "@solidjs/web";
import * as Solid from "solid-js";
const nonRouteComponentContext = process.env.NODE_ENV !== "production" ? /* @__PURE__ */ Solid.createContext(null) : void 0;
function renderInNonRouteComponentContext(render, component) {
	const Context = nonRouteComponentContext;
	return _$createComponent(Context, {
		value: component,
		get children() {
			return render();
		}
	});
}
export { nonRouteComponentContext, renderInNonRouteComponentContext };
