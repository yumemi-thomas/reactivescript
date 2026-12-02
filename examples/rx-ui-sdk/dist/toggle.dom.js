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
var _tmpl$2 = /* @__PURE__ */ _$template(`<span>`);
var _tmpl$3 = /* @__PURE__ */ _$template(`<div>`);
import __m0 from "./part.dom.js";
import { context as rt$context, effect as rt$effect, eq as rt$eq, inst as rt$inst, lendFn as rt$lendFn, lent as rt$lent, memo as rt$memo, module as rt$module, omit as rt$omit, owner as rt$owner, provide as rt$provide, show as rt$show, snapshot as rt$snapshot, untrack as rt$untrack, useGet as rt$useGet, view as rt$view, word as rt$word } from "@reactivescript/runtime";
import { fire as w$fire, give as w$give, setOptions as w$setOptions } from "./bridge.js";
import { create as w$create, uniqueId as w$uniqueId, binder as w$binder, elementProps as w$elementProps } from "./bridge.js";
import { apiOf as w$apiOf, classOf as w$classOf, styleOf as w$styleOf, viewOf as w$viewOf } from "./bridge.js";
import { toggle as w$toggle, toggleGroup as w$toggleGroup } from "./core.js";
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
	const v$apiOf = rt$word(__app, w$apiOf, "apiOf", "./bridge.js", "pure");
	const v$classOf = rt$word(__app, w$classOf, "classOf", "./bridge.js", "pure");
	const v$styleOf = rt$word(__app, w$styleOf, "styleOf", "./bridge.js", "pure");
	const v$viewOf = rt$word(__app, w$viewOf, "viewOf", "./bridge.js", "pure");
	const v$toggle = w$toggle;
	const v$toggleGroup = w$toggleGroup;
	const v$group = rt$context("group", () => null);
	const v$root = rt$context("root", null);
	function V$Toggle(v$props) {
		return rt$inst(() => {
			const __o = rt$owner();
			const v$pressed = rt$memo("pressed", (__prev) => v$props.pressed, undefined);
			const v$defaultPressed = rt$memo("defaultPressed", (__prev) => v$props.defaultPressed, undefined);
			const v$onPressedChange = rt$memo("onPressedChange", (__prev) => v$props.onPressedChange, undefined);
			const v$value = rt$memo("value", (__prev) => v$props.value, undefined);
			const v$disabled = rt$memo("disabled", (__prev) => v$props.disabled, undefined);
			const v$focusableWhenDisabled = rt$memo("focusableWhenDisabled", (__prev) => v$props.focusableWhenDisabled, undefined);
			const v$controller = rt$memo("controller", (__prev) => v$props.controller, undefined);
			const v$debug = rt$memo("debug", (__prev) => v$props.debug, undefined);
			const v$shown = () => v$props.children;
			const v$shownAs = rt$memo("shownAs", (__prev) => v$props.element, undefined);
			const v$user = rt$memo("user", (__prev) => v$props.ref, undefined);
			const v$rest = rt$memo("rest", (__prev) => rt$omit(v$props, "pressed", "defaultPressed", "onPressedChange", "value", "disabled", "focusableWhenDisabled", "controller", "debug", "children", "element", "ref"), undefined);
			const v$inside = rt$memo("inside", (__prev) => rt$useGet(v$group, __o), undefined);
			const v$options = rt$memo("options", (__prev) => ({
				"pressed": v$pressed(),
				"defaultPressed": v$defaultPressed(),
				"onPressedChange": v$onPressedChange(),
				"value": v$value(),
				"disabled": v$disabled(),
				"focusableWhenDisabled": v$focusableWhenDisabled(),
				"group": rt$eq(v$inside(), null) ? undefined : () => rt$lent(v$apiOf, "apiOf", "e", v$inside()),
				"controller": v$controller(),
				"debug": v$debug()
			}), undefined);
			const r$it = rt$inst(() => v$create(rt$untrack(() => v$toggle), v$options));
			const v$it = () => r$it;
			const v$$$1 = v$usePart(v$it, rt$untrack(() => "root"), rt$memo(null, () => ({})), v$rest, v$options);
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
				"onClick": (v$e) => {
					rt$lent(v$fire, "fire", "e-es", rt$snapshot(v$part), "click", v$e, v$props.onClick);
				},
				"onKeyDown": (v$e) => {
					rt$lent(v$fire, "fire", "e-es", rt$snapshot(v$part), "keydown", v$e, v$props.onKeyDown);
				},
				"onKeyUp": (v$e) => {
					rt$lent(v$fire, "fire", "e-es", rt$snapshot(v$part), "keyup", v$e, v$props.onKeyUp);
				}
			}), undefined);
			rt$provide(v$root, { get: rt$memo(null, () => ({
				"it": rt$lendFn(v$it(), "it"),
				"options": v$options()
			})) });
			rt$effect(__app, 2, () => [v$it(), v$options()], ($p) => rt$untrack(() => {
				return v$setOptions($p[0], $p[1]);
			}), [
				"@rx-ui-sdk/solid/src/toggle.rx:20",
				"it",
				"options"
			]);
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
									return rt$lent(v$classOf, "classOf", "se", v$props.class, v$now());
								},
								get style() {
									return rt$lent(v$styleOf, "styleOf", "see", v$props.style, v$now(), v$attrs().style);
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
		});
	}
	function V$ToggleIcon(v$props) {
		const __o = rt$owner();
		const v$mirror = rt$memo("mirror", (__prev) => v$props.mirror, undefined);
		const v$render = rt$memo("render", (__prev) => v$props.render, undefined);
		const v$user = rt$memo("user", (__prev) => v$props.ref, undefined);
		const v$rest = rt$memo("rest", (__prev) => rt$omit(v$props, "mirror", "render", "ref"), undefined);
		const v$scope = rt$memo("scope", (__prev) => rt$useGet(v$root, __o), undefined);
		const r$id = rt$inst(() => v$uniqueId());
		const v$id = () => r$id;
		const v$$$2 = v$usePart(rt$memo(null, () => v$scope().it), rt$untrack(() => "icon"), rt$memo(null, () => ({
			"mirror": v$mirror(),
			"id": v$props.id ?? rt$lendFn(v$id(), "id")
		})), v$rest, rt$memo(null, () => v$scope().options));
		const v$part = rt$memo("part", (__prev) => v$$$2().part, undefined);
		const v$attrs = rt$memo("attrs", (__prev) => v$$$2().attrs, undefined);
		const v$now = rt$memo("now", (__prev) => v$$$2().now, undefined);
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
					var _el$2 = _$getNextElement(_tmpl$2);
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
						return rt$show(rt$lent(v$viewOf, "viewOf", "se", v$props.children, v$now()));
					}));
					_$runHydrationEvents();
					return _el$2;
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
	function V$ToggleGroup(v$props) {
		return rt$inst(() => {
			const __o = rt$owner();
			const v$value = rt$memo("value", (__prev) => v$props.value, undefined);
			const v$defaultValue = rt$memo("defaultValue", (__prev) => v$props.defaultValue, undefined);
			const v$onValueChange = rt$memo("onValueChange", (__prev) => v$props.onValueChange, undefined);
			const v$multiple = rt$memo("multiple", (__prev) => v$props.multiple, undefined);
			const v$deselectable = rt$memo("deselectable", (__prev) => v$props.deselectable, undefined);
			const v$disabled = rt$memo("disabled", (__prev) => v$props.disabled, undefined);
			const v$orientation = rt$memo("orientation", (__prev) => v$props.orientation, undefined);
			const v$loop = rt$memo("loop", (__prev) => v$props.loop, undefined);
			const v$controller = rt$memo("controller", (__prev) => v$props.controller, undefined);
			const v$debug = rt$memo("debug", (__prev) => v$props.debug, undefined);
			const v$render = rt$memo("render", (__prev) => v$props.render, undefined);
			const v$user = rt$memo("user", (__prev) => v$props.ref, undefined);
			const v$rest = rt$memo("rest", (__prev) => rt$omit(v$props, "value", "defaultValue", "onValueChange", "multiple", "deselectable", "disabled", "orientation", "loop", "controller", "debug", "render", "ref"), undefined);
			const v$options = rt$memo("options", (__prev) => ({
				"value": rt$eq(v$value(), undefined) ? undefined : [...v$value()],
				"defaultValue": v$defaultValue(),
				"onValueChange": v$onValueChange(),
				"multiple": v$multiple(),
				"deselectable": v$deselectable(),
				"disabled": v$disabled(),
				"orientation": v$orientation(),
				"loop": v$loop(),
				"controller": v$controller(),
				"debug": v$debug()
			}), undefined);
			const r$it = rt$inst(() => v$create(rt$untrack(() => v$toggleGroup), v$options));
			const v$it = () => r$it;
			const v$$$3 = v$usePart(v$it, rt$untrack(() => "group"), rt$memo(null, () => ({})), v$rest, v$options);
			const v$part = rt$memo("part", (__prev) => v$$$3().part, undefined);
			const v$attrs = rt$memo("attrs", (__prev) => v$$$3().attrs, undefined);
			const v$now = rt$memo("now", (__prev) => v$$$3().now, undefined);
			const r$bind = rt$inst(() => v$binder(v$part));
			const v$bind = () => r$bind;
			const v$on_ = rt$memo("on_", (__prev) => ({ "ref": (v$e) => {
				rt$lent(rt$snapshot(v$bind), "bind", "e", v$e);
				rt$lent(v$give, "give", "ee", rt$snapshot(v$user), v$e);
			} }), undefined);
			rt$provide(v$group, { get: rt$memo(null, () => rt$lendFn(v$it(), "it")) });
			rt$effect(__app, 2, () => [v$it(), v$options()], ($p) => rt$untrack(() => {
				return v$setOptions($p[0], $p[1]);
			}), [
				"@rx-ui-sdk/solid/src/toggle.rx:56",
				"it",
				"options"
			]);
			return _$createComponent(_$Show, {
				get when() {
					return !rt$eq(v$render(), undefined);
				},
				get fallback() {
					const __o = rt$owner();
					return (() => {
						var _el$3 = _$getNextElement(_tmpl$3);
						_$spread(_el$3, [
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
						_$insert(_el$3, _$scope(() => {
							return rt$show(rt$lent(v$viewOf, "viewOf", "se", v$props.children, v$now()));
						}));
						_$runHydrationEvents();
						return _el$3;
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
	return {
		"Toggle": V$Toggle,
		"ToggleIcon": V$ToggleIcon,
		"ToggleGroup": V$ToggleGroup
	};
}
module.__rxFormat = 2;
//# sourceMappingURL=toggle.dom.js.map
