import { effect as rt$effect, inst as rt$inst, lendFn as rt$lendFn, lent as rt$lent, memo as rt$memo, owner as rt$owner, result as rt$result, source as rt$source, untrack as rt$untrack, word as rt$word } from "@reactivescript/runtime";
import { listen as w$listen } from "./bridge.js";
import { partOf as w$partOf, attrsOf as w$attrsOf, stateOf as w$stateOf } from "./bridge.js";
export default function module(__app) {
	const __B = __app.B;
	const __o = rt$owner();
	const v$listen = rt$word(__app, w$listen, "listen", "./bridge.js", "handler:1");
	const v$partOf = rt$word(__app, w$partOf, "partOf", "./bridge.js", "pure");
	const v$attrsOf = rt$word(__app, w$attrsOf, "attrsOf", "./bridge.js", "pure");
	const v$stateOf = rt$word(__app, w$stateOf, "stateOf", "./bridge.js", "pure instantiates ref:0 ref:1 ref:2 ref:3");
	function v$usePart(v$it, v$slot, v$named, v$user, v$options) {
		const __o = rt$owner();
		const [v$tick, w$tick] = rt$source("tick", rt$untrack(() => 0));
		const [v$attrsTick, w$attrsTick] = rt$source("attrsTick", rt$untrack(() => 0));
		const v$part = rt$memo("part", (__prev) => rt$lent(v$partOf, "partOf", "eee", v$it(), v$slot, v$named()), undefined);
		const v$attrs = rt$memo("attrs", (__prev) => rt$lent(v$attrsOf, "attrsOf", "-eees", v$part(), v$named(), v$user(), v$options(), v$attrsTick()), undefined);
		const r$now = rt$inst(() => v$stateOf(v$part, v$named, v$options, v$tick));
		const v$now = () => r$now;
		rt$effect(__app, 1, () => [v$part()], ($p) => rt$untrack(() => {
			return v$listen($p[0], (v$live) => {
				w$tick.set((v$t) => v$t + 1);
				if (!v$live) {
					w$attrsTick.set((v$t) => v$t + 1);
				} else {}
			});
		}), ["@rx-ui-sdk/solid/src/part.rx:12", "part"]);
		return rt$result(this, () => rt$memo(null, () => ({
			"part": rt$lendFn(v$part(), "part"),
			"attrs": rt$lendFn(v$attrs(), "attrs"),
			"now": rt$lendFn(v$now(), "now"),
			"tick": v$tick()
		})), () => ({
			"part": v$part,
			"attrs": v$attrs,
			"now": rt$untrack(() => rt$lendFn(v$now(), "now")),
			"tick": v$tick
		}));
	}
	return { "usePart": v$usePart };
}
module.__rxFormat = 2;
//# sourceMappingURL=part.dom.js.map
