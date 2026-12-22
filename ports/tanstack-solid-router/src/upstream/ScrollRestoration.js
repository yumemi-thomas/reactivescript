// packages/solid-router/src/ScrollRestoration.tsx of TanStack Router at 6625031e4a7bd0995710805feda7765b7bf0a403 (@tanstack/solid-router 2.0.0-rc.12): types removed
// and JSX compiled by build.mjs. Do not edit.
import { getElementScrollRestorationEntry, setupScrollRestoration } from "@tanstack/router-core";
import { useRouter } from "../rx.js";
function useScrollRestoration() {
	const router = useRouter();
	setupScrollRestoration(router, true);
}
function ScrollRestoration(_props) {
	useScrollRestoration();
	if (process.env.NODE_ENV === "development") {
		console.warn("The ScrollRestoration component is deprecated. Use createRouter's `scrollRestoration` option instead.");
	}
	return null;
}
function useElementScrollRestoration(options) {
	useScrollRestoration();
	return getElementScrollRestorationEntry(useRouter(), options);
}
export { ScrollRestoration, useElementScrollRestoration };
