// packages/solid-router/src/RouterProvider.tsx of TanStack Router at 6625031e4a7bd0995710805feda7765b7bf0a403 (@tanstack/solid-router 2.0.0-rc.12): types removed
// and JSX compiled by build.mjs. Do not edit.
import { createComponent as _$createComponent } from "@solidjs/web";
import { mergeProps as _$mergeProps } from "@solidjs/web";
import * as Solid from "solid-js";
import { isServer } from "@tanstack/router-core/isServer";
import { routerContext } from "./routerContext.js";
import { SafeFragment } from "./SafeFragment.js";
import { Matches } from "./Matches.js";
import { serializeMatchTransfer } from "./registryTransfer.js";
import { setupFlightDataConsumer } from "./flightData.js";
import { describeInitial } from "./observe.js";
const RouterContext = routerContext;
function RouterContextProvider({ router, children, ...rest }) {
	if (Object.keys(rest).length > 0) {
		Solid.runWithOwner(null, () => {
			router.update({
				...router.options,
				...rest,
				context: {
					...router.options.context,
					...rest.context
				}
			});
		});
	}
	const establish = () => Solid.createMemo(() => (isServer ?? router.isServer) && !router._serverResult ? router.load().then(() => true) : true);
	const ready = Solid.OBSERVE && (isServer ?? router.isServer) ? Solid.OBSERVE.attribution.withOrigin(describeInitial(router, () => router.latestLocation), establish) : establish();
	if (!(isServer ?? router.isServer)) {
		Solid.onCleanup(setupFlightDataConsumer(router));
	}
	const OptionalWrapper = router.options.Wrap || SafeFragment;
	return _$createComponent(OptionalWrapper, { get children() {
		return _$createComponent(RouterContext, {
			value: router,
			get children() {
				return _$createComponent(Solid.Show, {
					get when() {
						return ready();
					},
					children: (_) => {
						if (isServer ?? router.isServer) {
							serializeMatchTransfer(router);
						}
						return children();
					}
				});
			}
		});
	} });
}
function RouterProvider({ router, ...rest }) {
	return _$createComponent(RouterContextProvider, _$mergeProps({ router }, rest, { children: () => _$createComponent(Matches, {}) }));
}
export { RouterContextProvider, RouterProvider };
