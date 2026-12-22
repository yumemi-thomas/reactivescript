// packages/solid-router/src/awaited.tsx of TanStack Router at 6625031e4a7bd0995710805feda7765b7bf0a403 (@tanstack/solid-router 2.0.0-rc.12): types removed
// and JSX compiled by build.mjs. Do not edit.
import { createComponent as _$createComponent } from "@solidjs/web";
import * as Solid from "solid-js";
import { TSR_DEFERRED_PROMISE, defer } from "@tanstack/router-core";
function useAwaited({ promise: _promise }) {
	const promise = defer(_promise);
	const data = Solid.createMemo(async () => await promise);
	return [data(), promise];
}
function InnerAwait(props) {
	return _$createComponent(Solid.Show, {
		get when() {
			return props.ready();
		},
		children: (_) => {
			const state = props.deferred[TSR_DEFERRED_PROMISE];
			if (state.status === "error") {
				throw state.error;
			}
			if (state.status === "pending") {
				const streamed = props.deferred;
				if (streamed.s === 2) {
					throw streamed.v;
				}
				if (streamed.s === 1) {
					return props.children(streamed.v);
				}
			}
			return props.children(state.data);
		}
	});
}
function Await(props) {
	const deferred = defer(props.promise);
	const ready = Solid.createMemo(async () => {
		await deferred;
		return true;
	});
	const inner = _$createComponent(InnerAwait, {
		deferred,
		ready,
		get children() {
			return props.children;
		}
	});
	if (props.fallback === void 0) {
		return inner;
	}
	return _$createComponent(Solid.Loading, {
		get fallback() {
			return props.fallback;
		},
		children: inner
	});
}
export { Await, useAwaited };
