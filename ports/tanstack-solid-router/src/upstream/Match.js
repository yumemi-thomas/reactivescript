// packages/solid-router/src/Match.tsx of TanStack Router at 6625031e4a7bd0995710805feda7765b7bf0a403 (@tanstack/solid-router 2.0.0-rc.12): types removed
// and JSX compiled by build.mjs. Do not edit.
import { memo as _$memo } from "@solidjs/web";
import { createComponent as _$createComponent } from "@solidjs/web";
import { mergeProps as _$mergeProps } from "@solidjs/web";
import * as Solid from "solid-js";
import { rootRouteId } from "@tanstack/router-core";
import { isServer } from "@tanstack/router-core/isServer";
import { Dynamic } from "@solidjs/web";
import { CatchBoundary, ErrorComponent } from "./CatchBoundary.js";
import { useRouter } from "../rx.js";
import { CatchNotFound, getNotFound } from "./not-found.js";
import { nearestMatchContext } from "./matchContext.js";
import { SafeFragment } from "./SafeFragment.js";
import { renderRouteNotFound } from "./renderRouteNotFound.js";
import { ScrollRestoration } from "./scroll-restoration.js";
import { ClientOnly } from "../rx.js";
import { nonRouteComponentContext, renderInNonRouteComponentContext } from "./nonRouteComponentContext.js";
const NearestMatchContext = nearestMatchContext;
const renderScrollRestoration = isServer === false ? void 0 : (router, route) => (isServer ?? router.isServer) && route.parentRoute?.id === rootRouteId && router.options.scrollRestoration ? _$createComponent(ScrollRestoration, {}) : null;
const Match = (props) => {
	const router = useRouter();
	const currentMatch = Solid.createMemo(() => router.stores.getMatchStore(props.routeId).get());
	const matchState = Solid.createMemo(() => {
		const match = currentMatch();
		if (!match) {
			return null;
		}
		return {
			routeId: match.routeId,
			ssr: match.ssr,
			status: match.status
		};
	});
	const nearestMatch = [() => props.routeId, currentMatch];
	return _$createComponent(Solid.Show, {
		get when() {
			return matchState();
		},
		children: (currentMatchState) => {
			const route = router.routesById[props.routeId];
			const routeOptions = () => {
				currentMatchState();
				return route.options;
			};
			const resolvePendingComponent = Solid.createMemo(() => routeOptions().pendingComponent ?? router.options.defaultPendingComponent);
			const routeErrorComponent = Solid.createMemo(() => routeOptions().errorComponent ?? router.options.defaultErrorComponent);
			const routeNotFoundComponent = Solid.createMemo(() => route.isRoot ? routeOptions().notFoundComponent ?? router.options.notFoundRoute?.options.component ?? router.options.defaultNotFoundComponent : routeOptions().notFoundComponent ?? router.options.defaultNotFoundComponent);
			const resolvedNoSsr = Solid.createMemo(() => currentMatchState().ssr === false || currentMatchState().ssr === "data-only");
			const ResolvedNotFoundBoundary = Solid.createMemo(() => routeNotFoundComponent() ? CatchNotFound : SafeFragment);
			const ShellComponent = Solid.createMemo(() => route.isRoot ? route.options.shellComponent ?? SafeFragment : SafeFragment);
			const MatchContent = () => _$createComponent(Solid.Show, {
				get when() {
					return currentMatchState().status !== "pending";
				},
				get fallback() {
					if (process.env.NODE_ENV !== "production") {
						return renderInNonRouteComponentContext(() => _$createComponent(Dynamic, { get component() {
							return resolvePendingComponent();
						} }), "pendingComponent");
					}
					return _$createComponent(Dynamic, { get component() {
						return resolvePendingComponent();
					} });
				},
				get children() {
					return _$createComponent(MatchInner, {});
				}
			});
			const RouteContent = () => _$createComponent(Dynamic, {
				get component() {
					return ResolvedNotFoundBoundary();
				},
				fallback: (error) => {
					const notFoundError = getNotFound(error) ?? error;
					notFoundError.routeId ??= currentMatchState().routeId;
					if (notFoundError.routeId !== currentMatchState().routeId) {
						throw notFoundError;
					}
					return process.env.NODE_ENV !== "production" ? renderInNonRouteComponentContext(() => _$createComponent(Dynamic, _$mergeProps({ get component() {
						return routeNotFoundComponent();
					} }, notFoundError)), "notFoundComponent") : _$createComponent(Dynamic, _$mergeProps({ get component() {
						return routeNotFoundComponent();
					} }, notFoundError));
				},
				get children() {
					return _$createComponent(Solid.Switch, { get children() {
						return [_$createComponent(Solid.Match, {
							get when() {
								return resolvedNoSsr();
							},
							get children() {
								return _$createComponent(ClientOnly, {
									get fallback() {
										if (process.env.NODE_ENV !== "production") {
											return renderInNonRouteComponentContext(() => _$createComponent(Dynamic, { get component() {
												return resolvePendingComponent();
											} }), "pendingComponent");
										}
										return _$createComponent(Dynamic, { get component() {
											return resolvePendingComponent();
										} });
									},
									get children() {
										return _$createComponent(MatchContent, {});
									}
								});
							}
						}), _$createComponent(Solid.Match, {
							get when() {
								return !resolvedNoSsr();
							},
							get children() {
								return _$createComponent(MatchContent, {});
							}
						})];
					} });
				}
			});
			return _$createComponent(Dynamic, {
				get component() {
					return ShellComponent();
				},
				get children() {
					return [_$createComponent(NearestMatchContext, {
						value: nearestMatch,
						get children() {
							return _$createComponent(Solid.Show, {
								get when() {
									return routeErrorComponent();
								},
								get fallback() {
									return _$createComponent(RouteContent, {});
								},
								children: (errorComponent) => _$createComponent(CatchBoundary, {
									getResetKey: () => {
										const matches = router.stores.matches.get();
										const index = matches.findIndex((match) => match.routeId === props.routeId);
										if (index === -1) {
											return "";
										}
										let key = "";
										for (let i = index; i < matches.length; i++) {
											const match = matches[i];
											key += `${match.status}|${match.updatedAt},`;
										}
										return key;
									},
									get errorComponent() {
										return errorComponent();
									},
									onCatch: (error) => {
										const notFoundError = getNotFound(error);
										if (notFoundError) {
											notFoundError.routeId ??= currentMatchState().routeId;
											throw notFoundError;
										}
										if (process.env.NODE_ENV !== "production") {
											console.warn(`Warning: Error in route match: ${currentMatchState().routeId}`);
										}
										;
										(routeOptions().onCatch ?? router.options.defaultOnCatch)?.(error);
									},
									render: RouteContent
								})
							});
						}
					}), _$memo(() => {
						return renderScrollRestoration?.(router, route);
					})];
				}
			});
		}
	});
};
const MatchInner = () => {
	const router = useRouter();
	const nearestMatch = Solid.useContext(nearestMatchContext);
	const match = nearestMatch[1];
	const routeId = nearestMatch[0];
	const matchState = Solid.createMemo(() => {
		const currentMatch = match();
		const currentRouteId = routeId();
		if (!currentMatch || !currentRouteId) {
			return null;
		}
		const route = router.routesById[currentRouteId];
		const remount = route.options.remountDeps ?? router.options.defaultRemountDeps;
		let componentKey;
		if (!remount) {
			componentKey = currentRouteId;
		} else {
			const deps = remount({
				routeId: currentRouteId,
				loaderDeps: currentMatch.loaderDeps,
				params: currentMatch._strictParams,
				search: currentMatch._strictSearch
			});
			componentKey = JSON.stringify(deps) ?? currentRouteId;
		}
		return {
			route,
			routeId: currentRouteId,
			match: {
				id: currentMatch.id,
				status: currentMatch.status,
				error: currentMatch.error
			},
			componentKey
		};
	});
	return _$createComponent(Solid.Show, {
		get when() {
			return matchState();
		},
		children: (currentMatchState) => {
			const route = Solid.createMemo(() => currentMatchState().route);
			const currentMatch = Solid.createMemo(() => currentMatchState().match);
			const componentKey = Solid.createMemo(() => currentMatchState().componentKey);
			const OutComponent = Solid.createMemo(() => route().options.component ?? router.options.defaultComponent ?? Outlet);
			const keyedOut = () => _$createComponent(Solid.Show, {
				get when() {
					return componentKey();
				},
				keyed: true,
				children: (_key) => _$createComponent(Dynamic, { get component() {
					return OutComponent();
				} })
			});
			return _$createComponent(Solid.Switch, { get children() {
				return [
					_$createComponent(Solid.Match, {
						get when() {
							return currentMatch().status === "notFound";
						},
						children: (_) => Solid.untrack(() => renderRouteNotFound(router, route(), currentMatch().error))
					}),
					_$createComponent(Solid.Match, {
						get when() {
							return currentMatch().status === "error";
						},
						children: (_) => {
							const matchError = Solid.untrack(() => currentMatch().error);
							if (isServer ?? router.isServer) {
								const thrown = matchError;
								const error = typeof thrown === "object" && thrown !== null ? thrown : new Error(typeof thrown === "string" ? thrown : "Unknown error", { cause: thrown });
								const RouteErrorComponent = (route().options.errorComponent ?? router.options.defaultErrorComponent) || ErrorComponent;
								return process.env.NODE_ENV !== "production" ? renderInNonRouteComponentContext(() => _$createComponent(RouteErrorComponent, {
									error,
									reset: void 0,
									info: { componentStack: "" }
								}), "errorComponent") : _$createComponent(RouteErrorComponent, {
									error,
									reset: void 0,
									info: { componentStack: "" }
								});
							}
							throw matchError;
						}
					}),
					_$createComponent(Solid.Match, {
						get when() {
							return currentMatch().status === "success";
						},
						get children() {
							return keyedOut();
						}
					})
				];
			} });
		}
	});
};
const Outlet = () => {
	if (process.env.NODE_ENV !== "production") {
		const nonRouteComponent = Solid.useContext(nonRouteComponentContext);
		if (nonRouteComponent) {
			console.warn(`Warning: An <Outlet /> was rendered inside a ${nonRouteComponent}. <Outlet /> should only be rendered inside a route component.`);
		}
	}
	const router = useRouter();
	const nearestParentMatch = Solid.useContext(nearestMatchContext);
	const parentMatch = nearestParentMatch[1];
	const routeId = nearestParentMatch[0];
	const route = Solid.createMemo(() => {
		const currentRouteId = routeId();
		return currentRouteId ? router.routesById[currentRouteId] : void 0;
	});
	const parentNotFound = Solid.createMemo(() => parentMatch()?._notFound);
	const parentNotFoundError = Solid.createMemo(() => parentMatch()?.error);
	const childRouteId = Solid.createMemo(() => {
		if (parentNotFound()) {
			return void 0;
		}
		const currentRouteId = routeId();
		if (!currentRouteId) {
			return void 0;
		}
		const ids = router.stores.ids.get();
		return ids[ids.indexOf(currentRouteId) + 1];
	});
	return _$createComponent(Solid.Show, {
		get when() {
			return childRouteId();
		},
		keyed: true,
		get fallback() {
			return _$createComponent(Solid.Show, {
				get when() {
					return _$memo(() => {
						return !!parentNotFound();
					})() ? route() : parentNotFound();
				},
				children: (resolvedRoute) => Solid.untrack(() => renderRouteNotFound(router, resolvedRoute(), parentNotFoundError()))
			});
		},
		children: (currentChildRouteId) => _$createComponent(Match, { routeId: currentChildRouteId })
	});
};
export { Match, MatchInner, Outlet };
