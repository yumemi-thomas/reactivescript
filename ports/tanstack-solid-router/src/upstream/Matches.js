// packages/solid-router/src/Matches.tsx of TanStack Router at 6625031e4a7bd0995710805feda7765b7bf0a403 (@tanstack/solid-router 2.0.0-rc.12): types removed
// and JSX compiled by build.mjs. Do not edit.
import { useMatches, useParentMatches, useChildMatches } from "../rx.js";
import { memo as _$memo } from "@solidjs/web";
import { createComponent as _$createComponent } from "@solidjs/web";
import * as Solid from "solid-js";
import { replaceEqualDeep } from "@tanstack/router-core";
import { CatchBoundary, ErrorComponent } from "./CatchBoundary.js";
import { useRouter } from "../rx.js";
import { Rendered, Transitioner } from "./Transitioner.js";
import { nearestMatchContext } from "./matchContext.js";
import { SafeFragment } from "./SafeFragment.js";
import { Match } from "./Match.js";
const NearestMatchContext = nearestMatchContext;
function Matches() {
	const router = useRouter();
	const OptionalWrapper = router.options.InnerWrap || SafeFragment;
	return _$createComponent(OptionalWrapper, { get children() {
		return [
			_$createComponent(Transitioner, {}),
			_$createComponent(MatchesInner, {}),
			_$createComponent(Rendered, {})
		];
	} });
}
function MatchesInner() {
	const router = useRouter();
	const routeId = () => router.stores.ids.get()[0];
	const match = () => routeId() ? router.stores.byRoute.get(routeId())?.get() : void 0;
	const nearestMatch = [routeId, match];
	const matchContent = () => _$createComponent(Solid.Show, {
		get when() {
			return routeId();
		},
		keyed: true,
		children: (currentRouteId) => _$createComponent(Match, { routeId: currentRouteId })
	});
	if (router.options.disableGlobalCatchBoundary) {
		return _$createComponent(NearestMatchContext, {
			value: nearestMatch,
			get children() {
				return matchContent();
			}
		});
	}
	return _$createComponent(NearestMatchContext, {
		value: nearestMatch,
		get children() {
			return _$createComponent(CatchBoundary, {
				getResetKey: () => router.stores.matches.get(),
				render: matchContent,
				errorComponent: ErrorComponent,
				get onCatch() {
					return process.env.NODE_ENV !== "production" ? (error) => {
						console.warn(`Warning: The following error wasn't caught by any route! At the very least, consider setting an 'errorComponent' in your RootRoute!`);
						console.warn(`Warning: ${error.message || error.toString()}`);
					} : void 0;
				}
			});
		}
	});
}
function useMatchRoute() {
	const router = useRouter();
	return (opts) => {
		return Solid.createMemo(() => {
			const { pending, caseSensitive, fuzzy, includeSearch, ...rest } = opts;
			router.stores.location.get();
			router.stores.resolvedLocation.get();
			router.stores.status.get();
			return router.matchRoute(rest, {
				pending,
				caseSensitive,
				fuzzy,
				includeSearch
			});
		});
	};
}
function MatchRoute(props) {
	const matchRoute = useMatchRoute();
	const params = matchRoute(props);
	const renderedChild = Solid.createMemo(() => {
		const matchedParams = params();
		const child = props.children;
		if (typeof child === "function") {
			return child(matchedParams);
		}
		return matchedParams ? child : null;
	});
	return _$memo(renderedChild);
}
export { MatchRoute, Matches, useChildMatches, useMatchRoute, useMatches, useParentMatches };
