// packages/solid-router/src/CatchBoundary.tsx of TanStack Router at 6625031e4a7bd0995710805feda7765b7bf0a403 (@tanstack/solid-router 2.0.0-rc.12): types removed
// and JSX compiled by build.mjs. Do not edit.
import { ErrorComponent } from "../rx.js";
import { memo as _$memo } from "@solidjs/web";
import { createComponent as _$createComponent } from "@solidjs/web";
import * as Solid from "solid-js";
import { Dynamic } from "@solidjs/web";
import { renderInNonRouteComponentContext } from "./nonRouteComponentContext.js";
function CatchBoundary(props) {
	const [retryKey, setRetryKey] = Solid.createSignal({});
	let resetBoundary;
	let initialized = false;
	let previousKey;
	Solid.onCleanup(() => {
		resetBoundary = void 0;
	});
	Solid.createEffect(props.getResetKey, (key) => {
		if (!initialized) {
			initialized = true;
			previousKey = key;
			return;
		}
		if (key === previousKey) {
			return;
		}
		previousKey = key;
		const reset = resetBoundary;
		if (reset) {
			queueMicrotask(() => {
				if (resetBoundary !== reset) {
					return;
				}
				setRetryKey({});
				reset();
				Solid.flush();
			});
		}
	});
	return _$createComponent(Solid.Errored, {
		fallback: (error, reset) => {
			const thrown = Solid.untrack(error);
			const resolvedError = typeof thrown === "object" && thrown !== null ? thrown : new Error(typeof thrown === "string" ? thrown : "Unknown error", { cause: thrown });
			props.onCatch?.(resolvedError);
			resetBoundary = reset;
			if (process.env.NODE_ENV !== "production") {
				return _$createComponent(Solid.Loading, { get children() {
					return renderInNonRouteComponentContext(() => _$createComponent(Dynamic, {
						get component() {
							return props.errorComponent ?? ErrorComponent;
						},
						error: resolvedError,
						reset
					}), "errorComponent");
				} });
			}
			return _$createComponent(Solid.Loading, { get children() {
				return _$createComponent(Dynamic, {
					get component() {
						return props.errorComponent ?? ErrorComponent;
					},
					error: resolvedError,
					reset
				});
			} });
		},
		get children() {
			return _$createComponent(Solid.Show, {
				get when() {
					return retryKey();
				},
				keyed: true,
				children: (_retryKey) => props.render?.() ?? props.children
			});
		}
	});
}
export { CatchBoundary, ErrorComponent };
