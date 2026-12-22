// packages/solid-router/src/lazyRouteComponent.tsx of TanStack Router at 6625031e4a7bd0995710805feda7765b7bf0a403 (@tanstack/solid-router 2.0.0-rc.12): types removed
// and JSX compiled by build.mjs. Do not edit.
import { lazy } from "solid-js";
import { isModuleNotFoundError } from "@tanstack/router-core";
import { isServer } from "@tanstack/router-core/isServer";
function lazyRouteComponent(importer, exportName) {
	const resolvedExport = exportName ?? "default";
	let preloadPromise;
	const comp = lazy(() => importer().then((module) => {
		if (!module[resolvedExport]) {
			if (process.env.NODE_ENV !== "production") {
				throw new Error(`lazyRouteComponent: export "${resolvedExport}" not found`);
			}
			return {
				...module,
				[resolvedExport]: () => null
			};
		}
		return module;
	}, (error) => {
		if (isModuleNotFoundError(error) && error instanceof Error && typeof window !== "undefined" && typeof sessionStorage !== "undefined") {
			const storageKey = `tanstack_router_reload:${error.message}`;
			if (!sessionStorage.getItem(storageKey)) {
				sessionStorage.setItem(storageKey, "1");
				window.location.reload();
				return { [resolvedExport]: () => null };
			}
		}
		throw error;
	}), { export: resolvedExport });
	const load = comp.preload;
	comp.preload = () => {
		if (!preloadPromise) {
			preloadPromise = load().then(() => {
				if (!(isServer ?? typeof window === "undefined")) {
					comp.preload = void 0;
				}
			}, () => {
				preloadPromise = void 0;
			});
		}
		return preloadPromise;
	};
	return comp;
}
export { lazyRouteComponent };
