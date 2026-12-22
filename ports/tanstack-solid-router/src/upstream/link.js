// packages/solid-router/src/link.tsx of TanStack Router at 6625031e4a7bd0995710805feda7765b7bf0a403 (@tanstack/solid-router 2.0.0-rc.12): types removed
// and JSX compiled by build.mjs. Do not edit.
import { Link } from "../rx.js";
import { createComponent as _$createComponent } from "@solidjs/web";
import { mergeProps as _$mergeProps } from "@solidjs/web";
import * as Solid from "solid-js";
import { _isRouteDeparting, deepEqual, functionalUpdate, getUrlScheme, hasKeys, isDangerousProtocol, preloadWarning, removeTrailingSlash } from "@tanstack/router-core";
import { isServer } from "@tanstack/router-core/isServer";
import { Dynamic } from "@solidjs/web";
import { useRouter } from "../rx.js";
import { nearestMatchContext } from "./matchContext.js";
import { useIntersectionObserver } from "./utils.js";
import { useHydrated } from "../rx.js";
function mergeRefs(...refs) {
	const setRef = (ref, el) => {
		if (typeof ref === "function") {
			ref(el);
		} else if (Array.isArray(ref)) {
			for (const nestedRef of ref) {
				setRef(nestedRef, el);
			}
		}
	};
	return (el) => {
		for (const ref of refs) {
			setRef(ref, el);
		}
	};
}
function splitProps(props, keys) {
	const _local = {};
	const _rest = {};
	return [props, Solid.omit(props, ...keys)];
}
function useLinkProps(options) {
	const router = useRouter();
	const shouldHydrateHash = !isServer && !!router.options.ssr;
	const hasHydrated = useHydrated();
	let hasRenderFetched = false;
	const local = options;
	const propsSafeToSpread = Solid.omit(options, ...LINK_OPTION_KEYS);
	const routeId = Solid.untrack(Solid.useContext(nearestMatchContext)[0]);
	let holding = false;
	const currentLocation = Solid.createMemo((prev) => {
		const location = router.stores.location.get();
		holding = !!prev && !!_isRouteDeparting(router, routeId, location);
		return holding ? prev : location;
	});
	const dest = Solid.createMemo(() => {
		const dest2 = {};
		for (const key of NAVIGATION_KEYS) {
			const value = dest2[key] = options[key];
			if (isStore(value) || key === "mask" && value && Object.values(value).some(isStore)) {
				currentLocation();
			}
		}
		return dest2;
	}, { lazy: true });
	const linkState = Solid.createMemo((prev) => {
		const location = currentLocation();
		const to = local.to;
		const disabled = local.disabled;
		const scheme = typeof to === "string" && getUrlScheme(to);
		let href;
		let external;
		let active = false;
		if (scheme) {
			if (router.protocolAllowlist.has(scheme)) {
				external = to;
			} else {
				if (process.env.NODE_ENV !== "production") {
					console.warn(`Blocked Link with dangerous protocol: ${to}`);
				}
				external = null;
			}
		} else {
			const options_ = dest();
			options_._fromLocation = location;
			const next = Solid.untrack(() => router.buildLocation(options_));
			if (!disabled) {
				const shown = next.maskedLocation ?? next;
				const publicHref = shown.publicHref;
				const shownHref = shown.external ? publicHref : router.history.createHref(publicHref) || "/";
				if ((shown.external || shownHref !== publicHref) && isDangerousProtocol(shownHref, router.protocolAllowlist)) {
					if (process.env.NODE_ENV !== "production") {
						console.warn(`Blocked Link with dangerous protocol: ${shownHref}`);
					}
				} else {
					href = shownHref;
				}
			}
			external = !href && !disabled ? null : href && getUrlScheme(href) ? href : void 0;
			if (external === void 0) {
				const activeOptions = local.activeOptions;
				const currentPath = removeTrailingSlash(location.pathname, router.basepath);
				const nextPath = removeTrailingSlash(next.pathname, router.basepath);
				active = (activeOptions?.exact ? currentPath === nextPath : currentPath.startsWith(nextPath) && (currentPath.length === nextPath.length || currentPath[nextPath.length] === "/")) && (!(activeOptions?.includeSearch ?? true) || deepEqual(location.search, next.search, !activeOptions?.exact, activeOptions?.explicitUndefined)) && (!activeOptions?.includeHash || (shouldHydrateHash && !hasHydrated() ? "" : location.hash) === next.hash);
			}
		}
		href = external === null ? void 0 : external || href;
		return prev && prev[0] === href && prev[1] === external && prev[2] === active ? prev : [
			href,
			external,
			active
		];
	}, { lazy: true });
	const preload = Solid.createMemo(() => {
		if (local.reloadDocument || linkState()[1] !== void 0 || local.disabled) {
			return false;
		}
		return local.preload ?? router.options.defaultPreload;
	}, { lazy: true });
	const preloadDelay = () => local.preloadDelay ?? router.options.defaultPreloadDelay ?? 0;
	const navigationOptions = () => {
		const options_ = Solid.untrack(dest);
		return holding ? options_ : {
			...options_,
			_fromLocation: void 0
		};
	};
	const doPreload = () => router.preloadRoute(navigationOptions()).catch((err) => {
		console.warn(err);
		console.warn(preloadWarning);
	});
	const [ref, setRefSignal] = Solid.createSignal(null);
	const setRef = (el) => {
		Solid.runWithOwner(null, () => {
			setRefSignal(el);
		});
	};
	let preloadTimeout;
	const cancelPreload = () => {
		clearTimeout(preloadTimeout);
		preloadTimeout = void 0;
	};
	const enqueuePreload = (e) => {
		if (!e) {
			cancelPreload();
			return;
		}
		if (!(e.isIntersecting ?? preload() === "intent")) {
			if (e.isIntersecting === false) {
				cancelPreload();
			}
			return;
		}
		if (!preloadDelay()) {
			doPreload();
			return;
		}
		preloadTimeout ??= setTimeout(() => {
			preloadTimeout = void 0;
			doPreload();
		}, preloadDelay());
	};
	useIntersectionObserver(ref, enqueuePreload, preload);
	Solid.createEffect(preload, (preloadValue) => {
		if (hasRenderFetched) {
			return;
		}
		if (preloadValue === "render") {
			Solid.untrack(() => doPreload());
			hasRenderFetched = true;
		}
	});
	const handleClick = (e) => {
		const elementTarget = e.currentTarget.getAttribute("target");
		const effectiveTarget = local.target !== void 0 ? local.target : elementTarget;
		if (!local.disabled && linkState()[1] === void 0 && !(e.metaKey || e.altKey || e.ctrlKey || e.shiftKey) && !e.defaultPrevented && (!effectiveTarget || effectiveTarget === "_self") && e.button === 0) {
			e.preventDefault();
			cancelPreload();
			router.navigate(navigationOptions());
		}
	};
	const handleTouchStart = () => {
		if (preload() !== "intent") return;
		doPreload();
	};
	const handleLeave = () => {
		if (preload() === "intent") {
			cancelPreload();
		}
	};
	const onClick = createComposedHandler(() => local.onClick, handleClick);
	const onBlur = createComposedHandler(() => local.onBlur, handleLeave);
	const onFocus = createComposedHandler(() => local.onFocus, enqueuePreload);
	const onMouseEnter = createComposedHandler(() => local.onMouseEnter, enqueuePreload);
	const onMouseOver = createComposedHandler(() => local.onMouseOver, enqueuePreload);
	const onMouseLeave = createComposedHandler(() => local.onMouseLeave, handleLeave);
	const onMouseOut = createComposedHandler(() => local.onMouseOut, handleLeave);
	const onTouchStart = createComposedHandler(() => local.onTouchStart, handleTouchStart);
	const resolveLinkStateProps = () => {
		const [href, external, active] = linkState();
		const disabled = !!local.disabled || external === null;
		const intent = preload() === "intent";
		const base = {
			onClick,
			onBlur: intent ? onBlur : local.onBlur,
			onFocus: intent ? onFocus : local.onFocus,
			onMouseEnter: intent ? onMouseEnter : local.onMouseEnter,
			onMouseOver: intent ? onMouseOver : local.onMouseOver,
			onMouseLeave: intent ? onMouseLeave : local.onMouseLeave,
			onMouseOut: intent ? onMouseOut : local.onMouseOut,
			onTouchStart: intent ? onTouchStart : local.onTouchStart,
			href,
			disabled,
			target: local.target
		};
		if (disabled) {
			Object.assign(base, STATIC_DISABLED_PROPS);
		}
		if (local.activeProps === void 0 && local.inactiveProps === void 0 && local.class === void 0 && local.style === void 0) {
			return active ? Object.assign(base, STATIC_DEFAULT_ACTIVE_ATTRIBUTES) : base;
		}
		const stateProps = functionalUpdate((active ? local.activeProps : local.inactiveProps) ?? (active ? STATIC_ACTIVE_PROPS : EMPTY_OBJECT), {}) ?? EMPTY_OBJECT;
		const baseStyle = local.style;
		const stateStyle = stateProps.style;
		const style = baseStyle || stateStyle ? {
			...baseStyle,
			...stateStyle
		} : void 0;
		const baseClass = local.class;
		const stateClass = stateProps.class;
		const className = baseClass ? stateClass ? `${baseClass} ${stateClass}` : baseClass : stateClass;
		return {
			...base,
			...stateProps,
			// State props can override element props, but not routing options.
			href,
			disabled,
			target: base.target,
			...style && hasKeys(style) && { style },
			...className && { class: className },
			...active && STATIC_ACTIVE_ATTRIBUTES
		};
	};
	let resolved;
	const resolvedProps = () => resolved = resolveLinkStateProps();
	const linkRef = mergeRefs(setRef, (el) => {
		mergeRefs(Solid.untrack(() => resolved?.ref ?? local.ref))(el);
	});
	return Solid.merge(propsSafeToSpread, resolvedProps, { ref: linkRef });
}
const isStore = (value) => !!value?.[Solid.$PROXY];
const NAVIGATION_KEYS = [
	"to",
	"reloadDocument",
	"replace",
	"resetScroll",
	"hashScrollIntoView",
	"startTransition",
	"viewTransition",
	"ignoreBlocker",
	"params",
	"search",
	"hash",
	"state",
	"mask",
	"unsafeRelative",
	"from",
	"href"
];
const LINK_OPTION_KEYS = [
	...NAVIGATION_KEYS,
	"activeProps",
	"inactiveProps",
	"activeOptions",
	"preload",
	"preloadDelay",
	"preloadIntentProximity",
	"target",
	"disabled",
	"style",
	"class",
	"onClick",
	"onBlur",
	"onFocus",
	"onMouseEnter",
	"onMouseLeave",
	"onMouseOver",
	"onMouseOut",
	"onTouchStart"
];
const STATIC_ACTIVE_PROPS = { class: "active" };
const EMPTY_OBJECT = {};
const STATIC_DEFAULT_ACTIVE_ATTRIBUTES = {
	class: "active",
	"data-status": "active",
	"aria-current": "page"
};
const STATIC_DISABLED_PROPS = {
	role: "link",
	"aria-disabled": "true"
};
const STATIC_ACTIVE_ATTRIBUTES = {
	"data-status": "active",
	"aria-current": "page"
};
function callHandler(event, handler) {
	if (typeof handler === "function") {
		handler(event);
	} else {
		handler[0](handler[1], event);
	}
	return event.defaultPrevented;
}
function createComposedHandler(getHandler, fallback) {
	return (event) => {
		const handler = getHandler();
		if (!handler || !callHandler(event, handler)) fallback(event);
	};
}
function createLink(Comp) {
	return (props) => _$createComponent(Link, _$mergeProps(props, { _asChild: Comp }));
}
const linkOptions = (options) => {
	return options;
};
export { Link, createLink, linkOptions, useLinkProps };
