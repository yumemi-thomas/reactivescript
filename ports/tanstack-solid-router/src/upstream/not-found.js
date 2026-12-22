// packages/solid-router/src/not-found.tsx of TanStack Router at 6625031e4a7bd0995710805feda7765b7bf0a403 (@tanstack/solid-router 2.0.0-rc.12): types removed
// and JSX compiled by build.mjs. Do not edit.
import { DefaultGlobalNotFound } from "../rx.js";
import { createComponent as _$createComponent } from "@solidjs/web";
import { isNotFound } from "@tanstack/router-core";
import * as Solid from "solid-js";
import { CatchBoundary } from "./CatchBoundary.js";
import { useRouter } from "../rx.js";
function getNotFound(error) {
	if (isNotFound(error)) {
		return error;
	}
	if (isNotFound(error?.cause)) {
		return error.cause;
	}
	return void 0;
}
function CatchNotFound(props) {
	const router = useRouter();
	const pathname = Solid.createMemo(() => router.stores.location.get().pathname);
	const status = Solid.createMemo(() => router.stores.status.get());
	return _$createComponent(CatchBoundary, {
		getResetKey: () => `not-found-${pathname()}-${status()}`,
		onCatch: (error) => {
			const notFoundError = getNotFound(error);
			if (notFoundError) {
				props.onCatch?.(notFoundError);
			} else {
				throw error;
			}
		},
		errorComponent: ({ error }) => {
			const notFoundError = getNotFound(error);
			if (notFoundError) {
				return props.fallback?.(notFoundError);
			} else {
				throw error;
			}
		},
		get children() {
			return props.children;
		}
	});
}
export { CatchNotFound, DefaultGlobalNotFound, getNotFound };
