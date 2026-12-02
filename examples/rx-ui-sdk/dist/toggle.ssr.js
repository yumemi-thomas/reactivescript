import { memo as _$memo } from "@solidjs/web";
import { scope as _$scope } from "@solidjs/web";
import { escape as _$escape } from "@solidjs/web";
import { ssrElement as _$ssrElement } from "@solidjs/web";
import { ssrElementAttribute as _$ssrElementAttribute } from "@solidjs/web";
import { mergeProps as _$mergeProps } from "@solidjs/web";
import { Show as _$Show } from "@solidjs/web";
var _sk$ = (k) => k === "class" || k === "style";
var _m$ = Symbol(), _m$2 = Symbol(), _m$3 = Symbol(), _m$4 = Symbol(), _m$5 = Symbol(), _m$6 = Symbol(), _m$7 = Symbol(), _m$8 = Symbol(), _m$9 = Symbol();
var _d$ = {
	get() {
		const v$rest = this[_m$];
		const v$attrs = this[_m$2];
		const v$on_ = this[_m$3];
		const v$classOf = this[_m$4];
		const v$props = this[_m$5];
		const v$now = this[_m$6];
		const v$styleOf = this[_m$7];
		return {
			...v$rest(),
			...v$attrs(),
			...v$on_(),
			"class": rt$lendFn(rt$lent(v$classOf, "classOf", "se", v$props.class, v$now()), "classOf(…)"),
			"style": rt$lendFn(rt$lent(v$styleOf, "styleOf", "see", v$props.style, v$now(), v$attrs().style), "styleOf(…)")
		};
	},
	enumerable: true,
	configurable: true
}, _d$2 = {
	get() {
		const v$now = this[_m$6];
		return v$now();
	},
	enumerable: true,
	configurable: true
};
function _P$(_p, _p2, _p3, _p4, _p5, _p6, _p7) {
	this[_m$] = _p;
	this[_m$2] = _p2;
	this[_m$3] = _p3;
	this[_m$4] = _p4;
	this[_m$5] = _p5;
	this[_m$6] = _p6;
	this[_m$7] = _p7;
	Object.defineProperty(this, "attrs", _d$);
	Object.defineProperty(this, "state", _d$2);
}
_P$.prototype = Object.prototype;
var _d$3 = {
	get() {
		const v$props = this[_m$];
		return typeof v$props.element === "function";
	},
	enumerable: true,
	configurable: true
}, _d$4 = {
	get() {
		const v$rest = this[_m$2];
		const v$attrs = this[_m$3];
		const v$on_ = this[_m$4];
		const v$props = this[_m$];
		const v$now = this[_m$5];
		const v$classOf = this[_m$6];
		const v$styleOf = this[_m$7];
		const __o = rt$owner();
		return _$ssrElement("button", [
			v$rest,
			v$attrs,
			v$on_
		], () => {
			return _$scope(() => {
				return _$escape(rt$view(v$props.children, (V$view) => V$view(_$mergeProps(() => {
					return v$now();
				})), true));
			});
		}, true, _sk$, () => _$ssrElementAttribute("class", rt$lent(v$classOf, "classOf", "se", v$props.class, v$now())) + _$ssrElementAttribute("style", rt$lent(v$styleOf, "styleOf", "see", v$props.style, v$now(), v$attrs().style)));
	},
	enumerable: true,
	configurable: true
};
function _P$2(_p8, _p9, _p0, _p1, _p10, _p11, _p12, _p13) {
	this[_m$] = _p8;
	this[_m$2] = _p9;
	this[_m$3] = _p0;
	this[_m$4] = _p1;
	this[_m$5] = _p10;
	this[_m$6] = _p11;
	this[_m$7] = _p12;
	Object.defineProperty(this, "when", _d$3);
	Object.defineProperty(this, "fallback", _d$4);
	this.children = _p13;
}
_P$2.prototype = Object.prototype;
var _d$5 = {
	get() {
		const v$render = this[_m$];
		return !rt$eq(v$render(), undefined);
	},
	enumerable: true,
	configurable: true
}, _d$6 = {
	get() {
		const v$rest = this[_m$2];
		const v$attrs = this[_m$3];
		const v$on_ = this[_m$4];
		const v$viewOf = this[_m$5];
		const v$props = this[_m$6];
		const v$now = this[_m$7];
		const v$classOf = this[_m$8];
		const v$styleOf = this[_m$9];
		const __o = rt$owner();
		return _$ssrElement("span", [
			v$rest,
			v$attrs,
			v$on_
		], () => {
			return _$scope(() => {
				return _$escape(rt$show(rt$lent(v$viewOf, "viewOf", "se", v$props.children, v$now())));
			});
		}, true, _sk$, () => _$ssrElementAttribute("class", rt$lent(v$classOf, "classOf", "se", v$props.class, v$now())) + _$ssrElementAttribute("style", rt$lent(v$styleOf, "styleOf", "see", v$props.style, v$now(), v$attrs().style)));
	},
	enumerable: true,
	configurable: true
};
function _P$3(_p14, _p15, _p16, _p17, _p18, _p19, _p20, _p21, _p22, _p23) {
	this[_m$] = _p14;
	this[_m$2] = _p15;
	this[_m$3] = _p16;
	this[_m$4] = _p17;
	this[_m$5] = _p18;
	this[_m$6] = _p19;
	this[_m$7] = _p20;
	this[_m$8] = _p21;
	this[_m$9] = _p22;
	Object.defineProperty(this, "when", _d$5);
	Object.defineProperty(this, "fallback", _d$6);
	this.children = _p23;
}
_P$3.prototype = Object.prototype;
var _d$7 = {
	get() {
		const v$render = this[_m$];
		return !rt$eq(v$render(), undefined);
	},
	enumerable: true,
	configurable: true
}, _d$8 = {
	get() {
		const v$rest = this[_m$2];
		const v$attrs = this[_m$3];
		const v$on_ = this[_m$4];
		const v$viewOf = this[_m$5];
		const v$props = this[_m$6];
		const v$now = this[_m$7];
		const v$classOf = this[_m$8];
		const v$styleOf = this[_m$9];
		const __o = rt$owner();
		return _$ssrElement("div", [
			v$rest,
			v$attrs,
			v$on_
		], () => {
			return _$scope(() => {
				return _$escape(rt$show(rt$lent(v$viewOf, "viewOf", "se", v$props.children, v$now())));
			});
		}, true, _sk$, () => _$ssrElementAttribute("class", rt$lent(v$classOf, "classOf", "se", v$props.class, v$now())) + _$ssrElementAttribute("style", rt$lent(v$styleOf, "styleOf", "see", v$props.style, v$now(), v$attrs().style)));
	},
	enumerable: true,
	configurable: true
};
function _P$4(_p24, _p25, _p26, _p27, _p28, _p29, _p30, _p31, _p32, _p33) {
	this[_m$] = _p24;
	this[_m$2] = _p25;
	this[_m$3] = _p26;
	this[_m$4] = _p27;
	this[_m$5] = _p28;
	this[_m$6] = _p29;
	this[_m$7] = _p30;
	this[_m$8] = _p31;
	this[_m$9] = _p32;
	Object.defineProperty(this, "when", _d$7);
	Object.defineProperty(this, "fallback", _d$8);
	this.children = _p33;
}
_P$4.prototype = Object.prototype;
import __m0 from "./part.ssr.js";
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
			return _$Show(new _P$2(v$props, v$rest, v$attrs, v$on_, v$now, v$classOf, v$styleOf, (__item) => {
				const __o = rt$owner();
				return _$memo(() => {
					return rt$view(v$props.element, (V$view) => V$view(new _P$(v$rest, v$attrs, v$on_, v$classOf, v$props, v$now, v$styleOf)));
				});
			}));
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
		return _$Show(new _P$3(v$render, v$rest, v$attrs, v$on_, v$viewOf, v$props, v$now, v$classOf, v$styleOf, (__item) => {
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
		}));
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
			return _$Show(new _P$4(v$render, v$rest, v$attrs, v$on_, v$viewOf, v$props, v$now, v$classOf, v$styleOf, (__item) => {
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
			}));
		});
	}
	return {
		"Toggle": V$Toggle,
		"ToggleIcon": V$ToggleIcon,
		"ToggleGroup": V$ToggleGroup
	};
}
module.__rxFormat = 2;
//# sourceMappingURL=toggle.ssr.js.map
