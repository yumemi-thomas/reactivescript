// packages/solid-router/src/useBlocker.tsx of TanStack Router at 6625031e4a7bd0995710805feda7765b7bf0a403 (@tanstack/solid-router 2.0.0-rc.12): types removed
// and JSX compiled by build.mjs. Do not edit.
import { memo as _$memo } from "@solidjs/web";
import * as Solid from "solid-js";
import { useRouter } from "../rx.js";
import { dropRequest, holdRequest, noteRequest } from "./observe.js";
function _resolveBlockerOpts(opts, condition) {
	if (opts === void 0) {
		return {
			shouldBlockFn: () => true,
			withResolver: false
		};
	}
	if ("shouldBlockFn" in opts) {
		return opts;
	}
	if (typeof opts === "function") {
		const shouldBlock2 = Boolean(condition ?? true);
		const _customBlockerFn2 = async () => {
			if (shouldBlock2) return await opts();
			return false;
		};
		return {
			shouldBlockFn: _customBlockerFn2,
			enableBeforeUnload: shouldBlock2,
			withResolver: false
		};
	}
	const shouldBlock = Solid.createMemo(() => Boolean(opts.condition ?? true));
	const _customBlockerFn = async () => {
		if (shouldBlock() && opts.blockerFn !== void 0) {
			return await opts.blockerFn();
		}
		return shouldBlock();
	};
	return {
		get shouldBlockFn() {
			return _customBlockerFn;
		},
		get enableBeforeUnload() {
			return shouldBlock();
		},
		get withResolver() {
			return opts.blockerFn === void 0;
		}
	};
}
function useBlocker(opts, condition) {
	const props = Solid.merge({
		enableBeforeUnload: true,
		disabled: false,
		withResolver: false
	}, _resolveBlockerOpts(opts, condition));
	const router = useRouter();
	const [resolver, setResolver] = Solid.createSignal({
		status: "idle",
		current: void 0,
		next: void 0,
		action: void 0,
		proceed: void 0,
		reset: void 0
	});
	let disposeBlock;
	Solid.createEffect(() => props.disabled, (disabled) => {
		disposeBlock?.();
		disposeBlock = void 0;
		if (disabled) {
			return;
		}
		const blockerFnComposed = async (blockerFnArgs) => {
			holdRequest(router);
			function getLocation(location) {
				const parsedLocation = router.parseLocation(location);
				const [, rawParams, foundRoute] = router.getMatchedRoutes(parsedLocation.pathname);
				if (foundRoute === void 0) {
					return {
						routeId: "__notFound__",
						fullPath: parsedLocation.pathname,
						pathname: parsedLocation.pathname,
						params: rawParams,
						search: parsedLocation.search
					};
				}
				return {
					routeId: foundRoute.id,
					fullPath: foundRoute.fullPath,
					pathname: parsedLocation.pathname,
					params: rawParams,
					search: parsedLocation.search
				};
			}
			const current = getLocation(blockerFnArgs.currentLocation);
			const next = getLocation(blockerFnArgs.nextLocation);
			if (current.routeId === "__notFound__" && next.routeId !== "__notFound__") {
				return false;
			}
			const shouldBlock = await props.shouldBlockFn({
				action: blockerFnArgs.action,
				current,
				next
			});
			if (!props.withResolver) {
				if (shouldBlock) dropRequest(router);
				return shouldBlock;
			}
			if (!shouldBlock) {
				return false;
			}
			const promise = new Promise((resolve) => {
				setResolver({
					status: "blocked",
					current,
					next,
					action: blockerFnArgs.action,
					// The navigation goes ahead in the interaction that proceeds, as
					// `@solidjs/router`'s `retry()` makes it.
					proceed: () => {
						noteRequest(router);
						resolve(false);
					},
					reset: () => resolve(true)
				});
			});
			const canNavigateAsync = await promise;
			setResolver({
				status: "idle",
				current: void 0,
				next: void 0,
				action: void 0,
				proceed: void 0,
				reset: void 0
			});
			if (canNavigateAsync) dropRequest(router);
			return canNavigateAsync;
		};
		disposeBlock = router.history.block({
			blockerFn: blockerFnComposed,
			enableBeforeUnload: props.enableBeforeUnload
		});
	});
	Solid.onSettled(() => {
		return () => {
			disposeBlock?.();
			disposeBlock = void 0;
		};
	});
	return resolver;
}
const _resolvePromptBlockerArgs = (props) => {
	if ("shouldBlockFn" in props) {
		return props;
	}
	const shouldBlock = Solid.createMemo(() => Boolean(props.condition ?? true));
	const _customBlockerFn = async () => {
		if (shouldBlock() && props.blockerFn !== void 0) {
			return await props.blockerFn();
		}
		return shouldBlock;
	};
	return {
		shouldBlockFn: _customBlockerFn,
		get enableBeforeUnload() {
			return shouldBlock();
		},
		get withResolver() {
			return props.blockerFn === void 0;
		}
	};
};
const Block = function Block2(opts) {
	const propsWithChildren = { get children() {
		return opts.children;
	} };
	const args = _resolvePromptBlockerArgs(opts);
	const resolver = useBlocker(args);
	const children = Solid.createMemo(() => {
		const child = propsWithChildren.children;
		if (resolver && typeof child === "function") return child(resolver());
		return child;
	});
	return _$memo(children);
};
export { Block, useBlocker };
