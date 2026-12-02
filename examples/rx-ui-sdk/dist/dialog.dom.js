import { template as _$template } from "@solidjs/web";
import { getNextElement as _$getNextElement } from "@solidjs/web";
import { insert as _$insert } from "@solidjs/web";
import { scope as _$scope } from "@solidjs/web";
import { memo as _$memo } from "@solidjs/web";
import { createComponent as _$createComponent } from "@solidjs/web";
import { spread as _$spread } from "@solidjs/web";
import { mergeProps as _$mergeProps } from "@solidjs/web";
import { runHydrationEvents as _$runHydrationEvents } from "@solidjs/web";
import { Show as _$Show } from "@solidjs/web";
var _tmpl$ = /* @__PURE__ */ _$template(`<button>`);
var _tmpl$2 = /* @__PURE__ */ _$template(`<div>`);
var _tmpl$3 = /* @__PURE__ */ _$template(`<h2>`);
var _tmpl$4 = /* @__PURE__ */ _$template(`<p>`);
var _tmpl$5 = /* @__PURE__ */ _$template(`<span>`);
import __m0 from "./part.dom.js";
import { context as rt$context, effect as rt$effect, eq as rt$eq, inst as rt$inst, kids as rt$kids, lendFn as rt$lendFn, lent as rt$lent, memo as rt$memo, module as rt$module, omit as rt$omit, owner as rt$owner, provide as rt$provide, show as rt$show, slot as rt$slot, snapshot as rt$snapshot, untrack as rt$untrack, useGet as rt$useGet, view as rt$view, word as rt$word } from "@reactivescript/runtime";
import { fire as w$fire, give as w$give, setOptions as w$setOptions } from "./bridge.js";
import { create as w$create, uniqueId as w$uniqueId, binder as w$binder, elementProps as w$elementProps, register as w$register, entryOf as w$entryOf } from "./bridge.js";
import { presentOf as w$presentOf } from "./bridge.js";
import { classOf as w$classOf, styleOf as w$styleOf, viewOf as w$viewOf, portalTarget as w$portalTarget } from "./bridge.js";
import { dialog as w$primitive } from "./core.js";
import { Portal as w$Portal } from "./portal.js";
export default function module(__app) {
	const __B = __app.B;
	const __o = rt$owner();
	const __i0 = rt$module(__app, __m0, __m0);
	const v$usePart = __i0["usePart"];
	const v$fire = w$fire;
	const v$give = w$give;
	const v$setOptions = w$setOptions;
	const v$create = rt$word(__app, w$create, "create", "./bridge.js", "pure instantiates ref:1");
	const v$uniqueId = rt$word(__app, w$uniqueId, "uniqueId", "./bridge.js", "pure instantiates");
	const v$binder = rt$word(__app, w$binder, "binder", "./bridge.js", "pure instantiates ref:0");
	const v$elementProps = rt$word(__app, w$elementProps, "elementProps", "./bridge.js", "pure instantiates handler:1.ref handler:1.onClick handler:1.onPointerEnter handler:1.onPointerLeave handler:1.onFocusIn handler:1.onFocusOut handler:1.onKeyDown handler:1.onKeyUp ref:0 ref:1");
	const v$register = rt$word(__app, w$register, "register", "./bridge.js", "pure instantiates ref:0 ref:1");
	const v$entryOf = rt$word(__app, w$entryOf, "entryOf", "./bridge.js", "pure instantiates ref:0");
	const v$presentOf = rt$word(__app, w$presentOf, "presentOf", "./bridge.js", "pure");
	const v$classOf = rt$word(__app, w$classOf, "classOf", "./bridge.js", "pure");
	const v$styleOf = rt$word(__app, w$styleOf, "styleOf", "./bridge.js", "pure");
	const v$viewOf = rt$word(__app, w$viewOf, "viewOf", "./bridge.js", "pure");
	const v$portalTarget = rt$word(__app, w$portalTarget, "portalTarget", "./bridge.js", "pure");
	const v$primitive = w$primitive;
	const V$Portal = w$Portal;
	const v$dialog = rt$context("dialog", null);
	const v$nearest = rt$context("nearest", () => null);
	const v$trigger = rt$context("trigger", () => null);
	const v$rootContainer = rt$context("rootContainer", () => undefined);
	const v$inherited = rt$context("inherited", () => undefined);
	function V$Dialog(v$props) {
		return rt$inst(() => {
			const __o = rt$owner();
			const v$container = rt$memo("container", (__prev) => v$props.container, undefined);
			const v$open = rt$memo("open", (__prev) => v$props.open, undefined);
			const v$defaultOpen = rt$memo("defaultOpen", (__prev) => v$props.defaultOpen, undefined);
			const v$onOpenChange = rt$memo("onOpenChange", (__prev) => v$props.onOpenChange, undefined);
			const v$onOpenChangeComplete = rt$memo("onOpenChangeComplete", (__prev) => v$props.onOpenChangeComplete, undefined);
			const v$onPayloadChange = rt$memo("onPayloadChange", (__prev) => v$props.onPayloadChange, undefined);
			const v$dismissible = rt$memo("dismissible", (__prev) => v$props.dismissible, undefined);
			const v$onDismissAttempt = rt$memo("onDismissAttempt", (__prev) => v$props.onDismissAttempt, undefined);
			const v$closeOnOutsidePress = rt$memo("closeOnOutsidePress", (__prev) => v$props.closeOnOutsidePress, undefined);
			const v$persistentElements = rt$memo("persistentElements", (__prev) => v$props.persistentElements, undefined);
			const v$pendingAnnouncement = rt$memo("pendingAnnouncement", (__prev) => v$props.pendingAnnouncement, undefined);
			const v$modal = rt$memo("modal", (__prev) => v$props.modal, undefined);
			const v$presentation = rt$memo("presentation", (__prev) => v$props.presentation, undefined);
			const v$controller = rt$memo("controller", (__prev) => v$props.controller, undefined);
			const v$debug = rt$memo("debug", (__prev) => v$props.debug, undefined);
			const v$options = rt$memo("options", (__prev) => ({
				"open": v$open(),
				"defaultOpen": v$defaultOpen(),
				"onOpenChange": v$onOpenChange(),
				"onOpenChangeComplete": v$onOpenChangeComplete(),
				"onPayloadChange": v$onPayloadChange(),
				"dismissible": v$dismissible(),
				"onDismissAttempt": v$onDismissAttempt(),
				"closeOnOutsidePress": v$closeOnOutsidePress(),
				"persistentElements": v$persistentElements(),
				"pendingAnnouncement": v$pendingAnnouncement(),
				"modal": v$modal(),
				"presentation": v$presentation(),
				"controller": v$controller(),
				"debug": v$debug()
			}), undefined);
			const r$it = rt$inst(() => v$create(rt$untrack(() => v$primitive), v$options));
			const v$it = () => r$it;
			const v$scope = rt$memo("scope", (__prev) => ({
				"it": rt$lendFn(v$it(), "it"),
				"options": v$options()
			}), undefined);
			const r$registered = rt$inst(() => v$register(v$controller, v$scope));
			const v$registered = () => r$registered;
			rt$provide(v$dialog, { get: rt$memo(null, () => v$scope()) });
			rt$provide(v$nearest, { get: rt$memo(null, () => v$scope()) });
			rt$provide(v$rootContainer, { get: rt$memo(null, () => v$container()) });
			rt$effect(__app, 2, () => [v$it(), v$options()], ($p) => rt$untrack(() => {
				return v$setOptions($p[0], $p[1]);
			}), [
				"@rx-ui-sdk/solid/src/dialog.rx:24",
				"it",
				"options"
			]);
			return _$memo(() => {
				return rt$show(rt$lent(v$viewOf, "viewOf", "s", v$props.children));
			});
		});
	}
	function V$DialogTrigger(v$props) {
		return rt$inst(() => {
			const __o = rt$owner();
			const v$disabled = rt$memo("disabled", (__prev) => v$props.disabled, undefined);
			const v$focusableWhenDisabled = rt$memo("focusableWhenDisabled", (__prev) => v$props.focusableWhenDisabled, undefined);
			const v$payload = rt$memo("payload", (__prev) => v$props.payload, undefined);
			const v$shortcut = rt$memo("shortcut", (__prev) => v$props.shortcut, undefined);
			const v$controller = rt$memo("controller", (__prev) => v$props.controller, undefined);
			const v$shown = () => v$props.children;
			const v$shownAs = rt$memo("shownAs", (__prev) => v$props.element, undefined);
			const v$user = rt$memo("user", (__prev) => v$props.ref, undefined);
			const v$rest = rt$memo("rest", (__prev) => rt$omit(v$props, "disabled", "focusableWhenDisabled", "payload", "shortcut", "controller", "children", "element", "ref"), undefined);
			const v$around = rt$memo("around", (__prev) => rt$useGet(v$nearest, __o), undefined);
			const r$named = rt$inst(() => v$entryOf(v$controller));
			const v$named = r$named;
			const v$target = rt$memo("target", (__prev) => v$named() ?? v$around(), undefined);
			rt$provide(v$trigger, { get: rt$memo(null, () => ({
				"shortcut": v$shortcut(),
				"target": v$target()
			})) });
			return _$createComponent(_$Show, {
				get when() {
					return !rt$eq(v$target(), null);
				},
				get fallback() {
					const __o = rt$owner();
					const v$now = rt$memo("now", (__prev) => ({
						"open": false,
						"disabled": !!v$disabled()
					}), undefined);
					const v$attrs = rt$memo("attrs", (__prev) => ({
						"type": "button",
						"disabled": v$disabled() && !v$focusableWhenDisabled(),
						"aria-disabled": v$disabled() && v$focusableWhenDisabled() || undefined
					}), undefined);
					const v$on_ = rt$memo("on_", (__prev) => ({ "ref": (v$e) => {
						rt$lent(v$give, "give", "ee", rt$snapshot(v$user), v$e);
					} }), undefined);
					return _$createComponent(_$Show, {
						get when() {
							return typeof v$props.element === "function";
						},
						get fallback() {
							const __o = rt$owner();
							return (() => {
								var _el$ = _$getNextElement(_tmpl$);
								_$spread(_el$, [
									v$rest,
									v$attrs,
									v$on_,
									{
										get "class"() {
											return rt$lent(v$classOf, "classOf", "s", v$props.class, v$now());
										},
										get style() {
											return rt$lent(v$styleOf, "styleOf", "s", v$props.style, v$now(), undefined);
										}
									}
								], true);
								_$insert(_el$, _$scope(() => {
									return rt$view(v$props.children, (V$view) => _$createComponent(V$view, _$mergeProps(() => {
										return v$now();
									})), true);
								}));
								_$runHydrationEvents();
								return _el$;
							})();
						},
						children: (__item) => {
							const __o = rt$owner();
							return _$memo(() => {
								return rt$view(v$props.element, (V$view) => _$createComponent(V$view, {
									get attrs() {
										return {
											...v$rest(),
											...v$attrs(),
											...v$on_(),
											"class": rt$lendFn(rt$lent(v$classOf, "classOf", "s", v$props.class, v$now()), "classOf(…)"),
											"style": rt$lendFn(rt$lent(v$styleOf, "styleOf", "s", v$props.style, v$now(), undefined), "styleOf(…)")
										};
									},
									get state() {
										return v$now();
									}
								}));
							});
						}
					});
				},
				children: (__item) => {
					const __o = rt$owner();
					const r$id = rt$inst(() => v$uniqueId());
					const v$id = () => r$id;
					const v$$$1 = v$usePart(rt$memo(null, () => v$target().it), rt$untrack(() => "trigger"), rt$memo(null, () => ({
						"id": rt$lendFn(v$id(), "id"),
						"disabled": v$disabled(),
						"focusableWhenDisabled": v$focusableWhenDisabled(),
						"payload": v$payload(),
						"shortcut": v$shortcut()
					})), v$rest, rt$memo(null, () => v$target().options));
					const v$part = rt$memo("part", (__prev) => v$$$1().part, undefined);
					const v$attrs = rt$memo("attrs", (__prev) => v$$$1().attrs, undefined);
					const v$now = rt$memo("now", (__prev) => v$$$1().now, undefined);
					const r$bind = rt$inst(() => v$binder(v$part));
					const v$bind = () => r$bind;
					const v$on_ = rt$memo("on_", (__prev) => ({
						"ref": (v$e) => {
							rt$lent(rt$snapshot(v$bind), "bind", "e", v$e);
							rt$lent(v$give, "give", "ee", rt$snapshot(v$user), v$e);
						},
						"onPointerEnter": (v$e) => {
							rt$lent(v$fire, "fire", "e-es", rt$snapshot(v$part), "pointerenter", v$e, v$props.onPointerEnter);
						},
						"onPointerLeave": (v$e) => {
							rt$lent(v$fire, "fire", "e-es", rt$snapshot(v$part), "pointerleave", v$e, v$props.onPointerLeave);
						},
						"onFocusIn": (v$e) => {
							rt$lent(v$fire, "fire", "e-es", rt$snapshot(v$part), "focusin", v$e, v$props.onFocusIn);
						},
						"onFocusOut": (v$e) => {
							rt$lent(v$fire, "fire", "e-es", rt$snapshot(v$part), "focusout", v$e, v$props.onFocusOut);
						},
						"onKeyDown": (v$e) => {
							rt$lent(v$fire, "fire", "e-es", rt$snapshot(v$part), "keydown", v$e, v$props.onKeyDown);
						},
						"onClick": (v$e) => {
							rt$lent(v$fire, "fire", "e-es", rt$snapshot(v$part), "click", v$e, v$props.onClick);
						}
					}), undefined);
					return _$createComponent(_$Show, {
						get when() {
							return typeof v$props.element === "function";
						},
						get fallback() {
							const __o = rt$owner();
							return (() => {
								var _el$2 = _$getNextElement(_tmpl$);
								_$spread(_el$2, [
									v$rest,
									v$attrs,
									v$on_,
									{
										get "class"() {
											return rt$lent(v$classOf, "classOf", "se", v$props.class, v$now());
										},
										get style() {
											return rt$lent(v$styleOf, "styleOf", "see", v$props.style, v$now(), v$attrs().style);
										}
									}
								], true);
								_$insert(_el$2, _$scope(() => {
									return rt$view(v$props.children, (V$view) => _$createComponent(V$view, _$mergeProps(() => {
										return v$now();
									})), true);
								}));
								_$runHydrationEvents();
								return _el$2;
							})();
						},
						children: (__item) => {
							const __o = rt$owner();
							return _$memo(() => {
								return rt$view(v$props.element, (V$view) => _$createComponent(V$view, {
									get attrs() {
										return {
											...v$rest(),
											...v$attrs(),
											...v$on_(),
											"class": rt$lendFn(rt$lent(v$classOf, "classOf", "se", v$props.class, v$now()), "classOf(…)"),
											"style": rt$lendFn(rt$lent(v$styleOf, "styleOf", "see", v$props.style, v$now(), v$attrs().style), "styleOf(…)")
										};
									},
									get state() {
										return v$now();
									}
								}));
							});
						}
					});
				}
			});
		});
	}
	function V$Popup(v$props) {
		return rt$inst(() => {
			const __o = rt$owner();
			const v$target = rt$memo("target", (__prev) => v$props.inline ? null : rt$lent(v$portalTarget, "portalTarget", "s", v$props.inside), undefined);
			rt$provide(v$inherited, { get: rt$memo(null, () => v$props.inside) });
			return _$createComponent(_$Show, {
				get when() {
					return !rt$eq(v$target(), null);
				},
				get fallback() {
					const __o = rt$owner();
					return _$memo(() => {
						return rt$kids(v$props.children);
					});
				},
				children: (__item) => {
					const __o = rt$owner();
					return _$createComponent(V$Portal, {
						get mount() {
							return v$target();
						},
						get children() {
							return rt$kids(v$props.children);
						}
					});
				}
			});
		});
	}
	function V$Viewport(v$props) {
		const __o = rt$owner();
		const v$scope = rt$memo("scope", (__prev) => rt$useGet(v$dialog, __o), undefined);
		const v$named = rt$memo("named", (__prev) => ({}), undefined);
		const v$$$2 = v$usePart(rt$memo(null, () => v$scope().it), rt$untrack(() => "viewport"), v$named, rt$memo(null, () => ({})), rt$memo(null, () => v$scope().options));
		const v$part = rt$memo("part", (__prev) => v$$$2().part, undefined);
		const v$attrs = rt$memo("attrs", (__prev) => v$$$2().attrs, undefined);
		const v$tick = rt$memo("tick", (__prev) => v$$$2().tick, undefined);
		const v$present = rt$memo("present", (__prev) => rt$lent(v$presentOf, "presentOf", "e-ee", v$part(), v$named(), v$scope().options, v$tick()), undefined);
		return _$createComponent(_$Show, {
			get when() {
				return v$present();
			},
			get fallback() {
				const __o = rt$owner();
				return _$memo(() => {
					return rt$kids(v$props.children);
				});
			},
			children: (__item) => {
				const n$present = __item;
				const __o = rt$owner();
				const r$bind = rt$inst(() => v$binder(v$part));
				const v$bind = () => r$bind;
				const v$on_ = rt$memo("on_", (__prev) => ({ "ref": (v$e) => {
					rt$lent(rt$snapshot(v$bind), "bind", "e", v$e);
				} }), undefined);
				return (() => {
					var _el$3 = _$getNextElement(_tmpl$2);
					_$spread(_el$3, [v$attrs, v$on_], true);
					_$insert(_el$3, _$scope(() => {
						return rt$kids(v$props.children);
					}));
					_$runHydrationEvents();
					return _el$3;
				})();
			}
		});
	}
	function V$DialogBackdrop(v$props) {
		const __o = rt$owner();
		const v$render = rt$memo("render", (__prev) => v$props.render, undefined);
		const v$user = rt$memo("user", (__prev) => v$props.ref, undefined);
		const v$rest = rt$memo("rest", (__prev) => rt$omit(v$props, "render", "ref"), undefined);
		const v$scope = rt$memo("scope", (__prev) => rt$useGet(v$dialog, __o), undefined);
		const v$own_ = rt$memo("own_", (__prev) => rt$useGet(v$rootContainer, __o), undefined);
		const v$outer = rt$memo("outer", (__prev) => rt$useGet(v$inherited, __o), undefined);
		const v$named = rt$memo("named", (__prev) => ({}), undefined);
		const v$$$3 = v$usePart(rt$memo(null, () => v$scope().it), rt$untrack(() => "backdrop"), v$named, v$rest, rt$memo(null, () => v$scope().options));
		const v$part = rt$memo("part", (__prev) => v$$$3().part, undefined);
		const v$attrs = rt$memo("attrs", (__prev) => v$$$3().attrs, undefined);
		const v$now = rt$memo("now", (__prev) => v$$$3().now, undefined);
		const v$tick = rt$memo("tick", (__prev) => v$$$3().tick, undefined);
		const v$present = rt$memo("present", (__prev) => rt$lent(v$presentOf, "presentOf", "e-ee", v$part(), v$named(), v$scope().options, v$tick()), undefined);
		return _$createComponent(_$Show, {
			get when() {
				return v$present();
			},
			get fallback() {
				const __o = rt$owner();
				return null;
			},
			children: (__item) => {
				const n$present = __item;
				const __o = rt$owner();
				const r$bind = rt$inst(() => v$binder(v$part));
				const v$bind = () => r$bind;
				const v$on_ = rt$memo("on_", (__prev) => ({ "ref": (v$e) => {
					rt$lent(rt$snapshot(v$bind), "bind", "e", v$e);
					rt$lent(v$give, "give", "ee", rt$snapshot(v$user), v$e);
				} }), undefined);
				return _$createComponent(V$Popup, {
					get inside() {
						return v$own_() ?? v$outer();
					},
					get children() {
						return rt$slot(() => {
							const __o = rt$owner();
							return _$createComponent(_$Show, {
								get when() {
									return !rt$eq(v$render(), undefined);
								},
								get fallback() {
									const __o = rt$owner();
									return (() => {
										var _el$4 = _$getNextElement(_tmpl$2);
										_$spread(_el$4, [
											v$rest,
											v$attrs,
											v$on_,
											{
												get "class"() {
													return rt$lent(v$classOf, "classOf", "se", v$props.class, v$now());
												},
												get style() {
													return rt$lent(v$styleOf, "styleOf", "see", v$props.style, v$now(), v$attrs().style);
												}
											}
										], true);
										_$insert(_el$4, _$scope(() => {
											return rt$show(rt$lent(v$viewOf, "viewOf", "se", v$props.children, v$now()));
										}));
										_$runHydrationEvents();
										return _el$4;
									})();
								},
								children: (__item) => {
									const __o = rt$owner();
									const r$all = rt$inst(() => rt$lent(v$elementProps, "elementProps", "--ee", v$rest, rt$memo(null, () => ({
										...v$attrs(),
										...v$on_(),
										"class": rt$lendFn(rt$lent(v$classOf, "classOf", "se", v$props.class, v$now()), "classOf(…)"),
										"style": rt$lendFn(rt$lent(v$styleOf, "styleOf", "see", v$props.style, v$now(), v$attrs().style), "styleOf(…)")
									})), rt$untrack(() => rt$untrack(() => v$props)), rt$untrack(() => rt$untrack(() => v$now()))));
									const v$all = () => r$all;
									return _$memo(() => {
										return rt$show(rt$lent(v$viewOf, "viewOf", "e", v$render()(rt$lendFn(v$all(), "all"), v$now())));
									});
								}
							});
						});
					}
				});
			}
		});
	}
	function V$DialogContent(v$props) {
		const __o = rt$owner();
		const v$initialFocus = rt$memo("initialFocus", (__prev) => v$props.initialFocus, undefined);
		const v$finalFocus = rt$memo("finalFocus", (__prev) => v$props.finalFocus, undefined);
		const v$keepMounted = rt$memo("keepMounted", (__prev) => v$props.keepMounted, undefined);
		const v$inline = rt$memo("inline", (__prev) => v$props.inline, undefined);
		const v$container = rt$memo("container", (__prev) => v$props.container, undefined);
		const v$render = rt$memo("render", (__prev) => v$props.render, undefined);
		const v$user = rt$memo("user", (__prev) => v$props.ref, undefined);
		const v$rest = rt$memo("rest", (__prev) => rt$omit(v$props, "initialFocus", "finalFocus", "keepMounted", "inline", "container", "render", "ref"), undefined);
		const v$scope = rt$memo("scope", (__prev) => rt$useGet(v$dialog, __o), undefined);
		const v$fromRoot = rt$memo("fromRoot", (__prev) => rt$useGet(v$rootContainer, __o), undefined);
		const v$outer = rt$memo("outer", (__prev) => rt$useGet(v$inherited, __o), undefined);
		const v$named = rt$memo("named", (__prev) => ({
			"initialFocus": v$initialFocus(),
			"finalFocus": v$finalFocus(),
			"keepMounted": v$keepMounted(),
			"inline": v$inline()
		}), undefined);
		const v$$$4 = v$usePart(rt$memo(null, () => v$scope().it), rt$untrack(() => "content"), v$named, v$rest, rt$memo(null, () => v$scope().options));
		const v$part = rt$memo("part", (__prev) => v$$$4().part, undefined);
		const v$attrs = rt$memo("attrs", (__prev) => v$$$4().attrs, undefined);
		const v$now = rt$memo("now", (__prev) => v$$$4().now, undefined);
		const v$tick = rt$memo("tick", (__prev) => v$$$4().tick, undefined);
		const v$present = rt$memo("present", (__prev) => rt$lent(v$presentOf, "presentOf", "eeee", v$part(), v$named(), v$scope().options, v$tick()), undefined);
		return _$createComponent(_$Show, {
			get when() {
				return v$present();
			},
			get fallback() {
				const __o = rt$owner();
				return null;
			},
			children: (__item) => {
				const n$present = __item;
				const __o = rt$owner();
				const r$bind = rt$inst(() => v$binder(v$part));
				const v$bind = () => r$bind;
				const v$on_ = rt$memo("on_", (__prev) => ({
					"ref": (v$e) => {
						rt$lent(rt$snapshot(v$bind), "bind", "e", v$e);
						rt$lent(v$give, "give", "ee", rt$snapshot(v$user), v$e);
					},
					"onKeyDown": (v$e) => {
						rt$lent(v$fire, "fire", "e-es", rt$snapshot(v$part), "keydown", v$e, v$props.onKeyDown);
					}
				}), undefined);
				return _$createComponent(V$Popup, {
					get inside() {
						return v$container() ?? v$fromRoot() ?? v$outer();
					},
					get inline() {
						return v$inline();
					},
					get children() {
						return rt$slot(() => {
							const __o = rt$owner();
							return _$createComponent(V$Viewport, { get children() {
								return rt$slot(() => {
									const __o = rt$owner();
									return _$createComponent(_$Show, {
										get when() {
											return !rt$eq(v$render(), undefined);
										},
										get fallback() {
											const __o = rt$owner();
											return (() => {
												var _el$5 = _$getNextElement(_tmpl$2);
												_$spread(_el$5, [
													v$rest,
													v$attrs,
													v$on_,
													{
														get "class"() {
															return rt$lent(v$classOf, "classOf", "se", v$props.class, v$now());
														},
														get style() {
															return rt$lent(v$styleOf, "styleOf", "see", v$props.style, v$now(), v$attrs().style);
														}
													}
												], true);
												_$insert(_el$5, _$scope(() => {
													return rt$show(rt$lent(v$viewOf, "viewOf", "se", v$props.children, v$now()));
												}));
												_$runHydrationEvents();
												return _el$5;
											})();
										},
										children: (__item) => {
											const __o = rt$owner();
											const r$all = rt$inst(() => rt$lent(v$elementProps, "elementProps", "--ee", v$rest, rt$memo(null, () => ({
												...v$attrs(),
												...v$on_(),
												"class": rt$lendFn(rt$lent(v$classOf, "classOf", "se", v$props.class, v$now()), "classOf(…)"),
												"style": rt$lendFn(rt$lent(v$styleOf, "styleOf", "see", v$props.style, v$now(), v$attrs().style), "styleOf(…)")
											})), rt$untrack(() => rt$untrack(() => v$props)), rt$untrack(() => rt$untrack(() => v$now()))));
											const v$all = () => r$all;
											return _$memo(() => {
												return rt$show(rt$lent(v$viewOf, "viewOf", "e", v$render()(rt$lendFn(v$all(), "all"), v$now())));
											});
										}
									});
								});
							} });
						});
					}
				});
			}
		});
	}
	function V$DialogTitle(v$props) {
		const __o = rt$owner();
		const v$render = rt$memo("render", (__prev) => v$props.render, undefined);
		const v$user = rt$memo("user", (__prev) => v$props.ref, undefined);
		const v$rest = rt$memo("rest", (__prev) => rt$omit(v$props, "render", "ref"), undefined);
		const v$scope = rt$memo("scope", (__prev) => rt$useGet(v$dialog, __o), undefined);
		const v$$$5 = v$usePart(rt$memo(null, () => v$scope().it), rt$untrack(() => "title"), rt$memo(null, () => ({})), v$rest, rt$memo(null, () => v$scope().options));
		const v$part = rt$memo("part", (__prev) => v$$$5().part, undefined);
		const v$attrs = rt$memo("attrs", (__prev) => v$$$5().attrs, undefined);
		const v$now = rt$memo("now", (__prev) => v$$$5().now, undefined);
		const r$bind = rt$inst(() => v$binder(v$part));
		const v$bind = () => r$bind;
		const v$on_ = rt$memo("on_", (__prev) => ({ "ref": (v$e) => {
			rt$lent(rt$snapshot(v$bind), "bind", "e", v$e);
			rt$lent(v$give, "give", "ee", rt$snapshot(v$user), v$e);
		} }), undefined);
		return _$createComponent(_$Show, {
			get when() {
				return !rt$eq(v$render(), undefined);
			},
			get fallback() {
				const __o = rt$owner();
				return (() => {
					var _el$6 = _$getNextElement(_tmpl$3);
					_$spread(_el$6, [
						v$rest,
						v$attrs,
						v$on_,
						{
							get "class"() {
								return rt$lent(v$classOf, "classOf", "se", v$props.class, v$now());
							},
							get style() {
								return rt$lent(v$styleOf, "styleOf", "see", v$props.style, v$now(), v$attrs().style);
							}
						}
					], true);
					_$insert(_el$6, _$scope(() => {
						return rt$show(rt$lent(v$viewOf, "viewOf", "se", v$props.children, v$now()));
					}));
					_$runHydrationEvents();
					return _el$6;
				})();
			},
			children: (__item) => {
				const __o = rt$owner();
				const r$all = rt$inst(() => rt$lent(v$elementProps, "elementProps", "--ee", v$rest, rt$memo(null, () => ({
					...v$attrs(),
					...v$on_(),
					"class": rt$lendFn(rt$lent(v$classOf, "classOf", "se", v$props.class, v$now()), "classOf(…)"),
					"style": rt$lendFn(rt$lent(v$styleOf, "styleOf", "see", v$props.style, v$now(), v$attrs().style), "styleOf(…)")
				})), rt$untrack(() => rt$untrack(() => v$props)), rt$untrack(() => rt$untrack(() => v$now()))));
				const v$all = () => r$all;
				return _$memo(() => {
					return rt$show(rt$lent(v$viewOf, "viewOf", "e", v$render()(rt$lendFn(v$all(), "all"), v$now())));
				});
			}
		});
	}
	function V$DialogDescription(v$props) {
		const __o = rt$owner();
		const v$render = rt$memo("render", (__prev) => v$props.render, undefined);
		const v$user = rt$memo("user", (__prev) => v$props.ref, undefined);
		const v$rest = rt$memo("rest", (__prev) => rt$omit(v$props, "render", "ref"), undefined);
		const v$scope = rt$memo("scope", (__prev) => rt$useGet(v$dialog, __o), undefined);
		const v$$$6 = v$usePart(rt$memo(null, () => v$scope().it), rt$untrack(() => "description"), rt$memo(null, () => ({})), v$rest, rt$memo(null, () => v$scope().options));
		const v$part = rt$memo("part", (__prev) => v$$$6().part, undefined);
		const v$attrs = rt$memo("attrs", (__prev) => v$$$6().attrs, undefined);
		const v$now = rt$memo("now", (__prev) => v$$$6().now, undefined);
		const r$bind = rt$inst(() => v$binder(v$part));
		const v$bind = () => r$bind;
		const v$on_ = rt$memo("on_", (__prev) => ({ "ref": (v$e) => {
			rt$lent(rt$snapshot(v$bind), "bind", "e", v$e);
			rt$lent(v$give, "give", "ee", rt$snapshot(v$user), v$e);
		} }), undefined);
		return _$createComponent(_$Show, {
			get when() {
				return !rt$eq(v$render(), undefined);
			},
			get fallback() {
				const __o = rt$owner();
				return (() => {
					var _el$7 = _$getNextElement(_tmpl$4);
					_$spread(_el$7, [
						v$rest,
						v$attrs,
						v$on_,
						{
							get "class"() {
								return rt$lent(v$classOf, "classOf", "se", v$props.class, v$now());
							},
							get style() {
								return rt$lent(v$styleOf, "styleOf", "see", v$props.style, v$now(), v$attrs().style);
							}
						}
					], true);
					_$insert(_el$7, _$scope(() => {
						return rt$show(rt$lent(v$viewOf, "viewOf", "se", v$props.children, v$now()));
					}));
					_$runHydrationEvents();
					return _el$7;
				})();
			},
			children: (__item) => {
				const __o = rt$owner();
				const r$all = rt$inst(() => rt$lent(v$elementProps, "elementProps", "--ee", v$rest, rt$memo(null, () => ({
					...v$attrs(),
					...v$on_(),
					"class": rt$lendFn(rt$lent(v$classOf, "classOf", "se", v$props.class, v$now()), "classOf(…)"),
					"style": rt$lendFn(rt$lent(v$styleOf, "styleOf", "see", v$props.style, v$now(), v$attrs().style), "styleOf(…)")
				})), rt$untrack(() => rt$untrack(() => v$props)), rt$untrack(() => rt$untrack(() => v$now()))));
				const v$all = () => r$all;
				return _$memo(() => {
					return rt$show(rt$lent(v$viewOf, "viewOf", "e", v$render()(rt$lendFn(v$all(), "all"), v$now())));
				});
			}
		});
	}
	function V$DialogClose(v$props) {
		const __o = rt$owner();
		const v$value = rt$memo("value", (__prev) => v$props.value, undefined);
		const v$action_ = rt$memo("action_", (__prev) => v$props.action, undefined);
		const v$render = rt$memo("render", (__prev) => v$props.render, undefined);
		const v$user = rt$memo("user", (__prev) => v$props.ref, undefined);
		const v$rest = rt$memo("rest", (__prev) => rt$omit(v$props, "value", "action", "render", "ref"), undefined);
		const v$scope = rt$memo("scope", (__prev) => rt$useGet(v$dialog, __o), undefined);
		const r$id = rt$inst(() => v$uniqueId());
		const v$id = () => r$id;
		const v$$$7 = v$usePart(rt$memo(null, () => v$scope().it), rt$untrack(() => "close"), rt$memo(null, () => ({
			"id": v$props.id ?? rt$lendFn(v$id(), "id"),
			"value": v$value(),
			"action": v$action_()
		})), v$rest, rt$memo(null, () => v$scope().options));
		const v$part = rt$memo("part", (__prev) => v$$$7().part, undefined);
		const v$attrs = rt$memo("attrs", (__prev) => v$$$7().attrs, undefined);
		const v$now = rt$memo("now", (__prev) => v$$$7().now, undefined);
		const r$bind = rt$inst(() => v$binder(v$part));
		const v$bind = () => r$bind;
		const v$on_ = rt$memo("on_", (__prev) => ({
			"ref": (v$e) => {
				rt$lent(rt$snapshot(v$bind), "bind", "e", v$e);
				rt$lent(v$give, "give", "ee", rt$snapshot(v$user), v$e);
			},
			"onClick": (v$e) => {
				rt$lent(v$fire, "fire", "e-es", rt$snapshot(v$part), "click", v$e, v$props.onClick);
			}
		}), undefined);
		return _$createComponent(_$Show, {
			get when() {
				return !rt$eq(v$render(), undefined);
			},
			get fallback() {
				const __o = rt$owner();
				return (() => {
					var _el$8 = _$getNextElement(_tmpl$);
					_$spread(_el$8, [
						v$rest,
						v$attrs,
						v$on_,
						{
							get "class"() {
								return rt$lent(v$classOf, "classOf", "se", v$props.class, v$now());
							},
							get style() {
								return rt$lent(v$styleOf, "styleOf", "see", v$props.style, v$now(), v$attrs().style);
							}
						}
					], true);
					_$insert(_el$8, _$scope(() => {
						return rt$show(rt$lent(v$viewOf, "viewOf", "se", v$props.children, v$now()));
					}));
					_$runHydrationEvents();
					return _el$8;
				})();
			},
			children: (__item) => {
				const __o = rt$owner();
				const r$all = rt$inst(() => rt$lent(v$elementProps, "elementProps", "--ee", v$rest, rt$memo(null, () => ({
					...v$attrs(),
					...v$on_(),
					"class": rt$lendFn(rt$lent(v$classOf, "classOf", "se", v$props.class, v$now()), "classOf(…)"),
					"style": rt$lendFn(rt$lent(v$styleOf, "styleOf", "see", v$props.style, v$now(), v$attrs().style), "styleOf(…)")
				})), rt$untrack(() => rt$untrack(() => v$props)), rt$untrack(() => rt$untrack(() => v$now()))));
				const v$all = () => r$all;
				return _$memo(() => {
					return rt$show(rt$lent(v$viewOf, "viewOf", "e", v$render()(rt$lendFn(v$all(), "all"), v$now())));
				});
			}
		});
	}
	function V$DialogShortcut(v$props) {
		const __o = rt$owner();
		const v$shortcut = rt$memo("shortcut", (__prev) => v$props.shortcut, undefined);
		const v$render = rt$memo("render", (__prev) => v$props.render, undefined);
		const v$user = rt$memo("user", (__prev) => v$props.ref, undefined);
		const v$rest = rt$memo("rest", (__prev) => rt$omit(v$props, "shortcut", "render", "ref"), undefined);
		const v$around = rt$memo("around", (__prev) => rt$useGet(v$nearest, __o), undefined);
		const v$within = rt$memo("within", (__prev) => rt$useGet(v$trigger, __o), undefined);
		const v$target = rt$memo("target", (__prev) => v$around() ?? v$within()?.target ?? null, undefined);
		return _$createComponent(_$Show, {
			get when() {
				return !rt$eq(v$target(), null);
			},
			get fallback() {
				const __o = rt$owner();
				return null;
			},
			children: (__item) => {
				const __o = rt$owner();
				const v$$$8 = v$usePart(rt$memo(null, () => v$target().it), rt$untrack(() => "shortcut"), rt$memo(null, () => ({ "shortcut": v$shortcut() ?? v$within()?.shortcut })), v$rest, rt$memo(null, () => v$target().options));
				const v$part = rt$memo("part", (__prev) => v$$$8().part, undefined);
				const v$attrs = rt$memo("attrs", (__prev) => v$$$8().attrs, undefined);
				const v$now = rt$memo("now", (__prev) => v$$$8().now, undefined);
				const r$bind = rt$inst(() => v$binder(v$part));
				const v$bind = () => r$bind;
				const v$on_ = rt$memo("on_", (__prev) => ({ "ref": (v$e) => {
					rt$lent(rt$snapshot(v$bind), "bind", "e", v$e);
					rt$lent(v$give, "give", "ee", rt$snapshot(v$user), v$e);
				} }), undefined);
				const v$text = rt$memo("text", (__prev) => (v$s) => v$s.text, undefined);
				return _$createComponent(_$Show, {
					get when() {
						return !rt$eq(v$render(), undefined);
					},
					get fallback() {
						const __o = rt$owner();
						return (() => {
							var _el$9 = _$getNextElement(_tmpl$5);
							_$spread(_el$9, [
								v$rest,
								v$attrs,
								v$on_,
								{
									get "class"() {
										return rt$lent(v$classOf, "classOf", "se", v$props.class, v$now());
									},
									get style() {
										return rt$lent(v$styleOf, "styleOf", "see", v$props.style, v$now(), v$attrs().style);
									}
								}
							], true);
							_$insert(_el$9, _$scope(() => {
								return rt$show(rt$lent(v$viewOf, "viewOf", "ee", v$props.children ?? v$text(), v$now()));
							}));
							_$runHydrationEvents();
							return _el$9;
						})();
					},
					children: (__item) => {
						const __o = rt$owner();
						const r$all = rt$inst(() => rt$lent(v$elementProps, "elementProps", "--ee", v$rest, rt$memo(null, () => ({
							...v$attrs(),
							...v$on_(),
							"class": rt$lendFn(rt$lent(v$classOf, "classOf", "se", v$props.class, v$now()), "classOf(…)"),
							"style": rt$lendFn(rt$lent(v$styleOf, "styleOf", "see", v$props.style, v$now(), v$attrs().style), "styleOf(…)")
						})), rt$untrack(() => rt$untrack(() => v$props)), rt$untrack(() => rt$untrack(() => v$now())), rt$untrack(() => v$text())));
						const v$all = () => r$all;
						return _$memo(() => {
							return rt$show(rt$lent(v$viewOf, "viewOf", "e", v$render()(rt$lendFn(v$all(), "all"), v$now())));
						});
					}
				});
			}
		});
	}
	return {
		"Dialog": V$Dialog,
		"DialogTrigger": V$DialogTrigger,
		"DialogBackdrop": V$DialogBackdrop,
		"DialogContent": V$DialogContent,
		"DialogTitle": V$DialogTitle,
		"DialogDescription": V$DialogDescription,
		"DialogClose": V$DialogClose,
		"DialogShortcut": V$DialogShortcut
	};
}
module.__rxFormat = 2;
//# sourceMappingURL=dialog.dom.js.map
