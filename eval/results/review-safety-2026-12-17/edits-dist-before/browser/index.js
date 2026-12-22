import { createAsks as w$createAsks, copy as w$copy, messageOf as w$messageOf, sameKey as w$sameKey } from "./host/asks.js";
export default function module(__rt) {
	if (__rt.abi !== 1) throw Error("[reactivescript] index.rx was compiled for runtime ABI 1, and the @reactivescript/runtime it loaded has " + (__rt.abi ?? "none: it is older") + ". Install one version of @reactivescript/compiler and @reactivescript/runtime, then rebuild; a package's own dist is rebuilt by its author (rxc build --lib) or updated.");
	const __B = __rt.b;
	const __o = __rt.owner();
	const v$createAsks = w$createAsks;
	const v$copy = w$copy;
	const v$messageOf = w$messageOf;
	const v$sameKey = w$sameKey;
	function v$createEdits(v$options) {
		v$options = __rt.refArg(v$options);
		const __o = __rt.owner();
		const v$run = __rt.action(function* (v$op) {
			v$op = __rt.keep(v$op);
			let v$id = __rt.keep(__rt.untrack(() => __rt.snapshot(v$asks)?.nextEdit()));
			let v$seen = __rt.keep(__rt.untrack(() => __rt.snapshot(v$asks)?.seen()));
			__rt.onFlush(() => {
				w$kept.set((v$es) => [...__rt.untrack(() => v$es?.filter((v$e) => __rt.eq(__rt.untrack(() => v$e?.savedAt), null) || __rt.untrack(() => v$e?.savedAt) >= v$seen)), {
					"id": v$id,
					"op": v$op,
					"savedAt": null
				}]);
			});
			try {
				yield __rt.awaited(__rt.untrack(() => __rt.snapshot(v$options)?.save(v$op)));
			} catch (v$e) {
				__rt.onFlush(() => {
					w$failed.set((v$es) => [...v$es, {
						"id": v$id,
						"op": v$op,
						"error": v$messageOf(v$e)
					}]);
				});
				__rt.onFlush(() => {
					w$kept.set((v$es) => __rt.untrack(() => v$es?.filter((v$x) => !__rt.eq(__rt.untrack(() => v$x?.id), v$id))));
				});
				return false;
			}
			let v$savedAt = __rt.keep(__rt.untrack(() => __rt.snapshot(v$asks)?.accept()));
			let v$unread = __rt.keep(__rt.untrack(() => __rt.snapshot(v$asks)?.unread()));
			__rt.onFlush(() => {
				w$kept.set((v$es) => __rt.untrack(() => v$es?.map((v$x) => __rt.eq(__rt.untrack(() => v$x?.id), v$id) ? {
					...v$x,
					"savedAt": v$savedAt
				} : v$x)));
				if (v$unread) {
					w$tries.set((v$n) => v$n + 1);
				} else {}
			});
			if (!v$unread) {
				yield __rt.awaited(v$reload());
			} else {}
			return true;
		});
		const v$reload = __rt.action(function* () {
			if (__rt.untrack(() => __rt.snapshot(v$asks)?.unread())) {
				__rt.onFlush(() => {
					w$tries.set((v$n) => v$n + 1);
				});
				return;
			} else {}
			let v$asked = __rt.untrack(() => __rt.snapshot(v$asks)?.now()) + 1;
			try {
				let v$answer = __rt.keep(yield __rt.awaited(__rt.untrack(() => __rt.snapshot(v$asks)?.again(__rt.snapshot(v$options)?.key))));
				__rt.onFlush(() => {
					w$newer.set((v$old) => !__rt.eq(v$old, null) && __rt.untrack(() => __rt.snapshot(v$asks)?.place(v$old)) > v$asked ? v$old : v$answer);
					if (__rt.untrack(() => __rt.snapshot(v$asks)?.found())) {
						w$tries.set((v$n) => v$n + 1);
					} else {}
				});
			} catch (v$e) {
				__rt.onFlush(() => {
					w$refused.set((v$r) => __rt.untrack(() => v$r?.asked) > v$asked ? v$r : {
						"asked": v$asked,
						"message": v$messageOf(v$e)
					});
				});
			}
		});
		const v$dismiss = __rt.action(function* (v$id) {
			__rt.onFlush(() => {
				w$failed.set((v$es) => __rt.untrack(() => v$es?.filter((v$e) => !__rt.eq(__rt.untrack(() => v$e?.id), v$id))));
			});
		});
		const __inst$v$asks = __rt.instance(() => [__rt.untrack(() => (v$k) => v$options()?.read(v$k))], (__a) => v$createAsks(...__a));
		const v$asks = __inst$v$asks;
		const [v$tries, w$tries] = __rt.source("tries", __rt.untrack(() => 0));
		const v$first = __rt.memo("first", (__prev) => __rt.awaited(v$asks()?.ask(v$options()?.key, v$tries())), undefined);
		const [v$newer, w$newer] = __rt.source("newer", __rt.untrack(() => null));
		const [v$kept, w$kept] = __rt.source("kept", __rt.untrack(() => []));
		const [v$failed, w$failed] = __rt.source("failed", __rt.untrack(() => []));
		const [v$refused, w$refused] = __rt.source("refused", __rt.untrack(() => ({
			"asked": 0,
			"message": ""
		})));
		const v$shown = __rt.memo("shown", (__prev) => !__rt.eq(v$newer(), null) && v$asks()?.place(v$newer()) > v$asks()?.place(v$first()) && v$sameKey(v$newer()?.key, v$first()?.key) ? v$newer() : v$first(), undefined);
		const v$over = __rt.memo("over", (__prev) => v$kept()?.filter((v$e) => __rt.eq(v$e?.savedAt, null) || v$e?.savedAt >= v$asks()?.place(v$shown())), undefined);
		const v$value = __rt.memo("value", (__prev) => v$over()?.reduce((v$v, v$e) => v$options()?.apply(v$v, v$e?.op, v$shown()?.key), v$copy(v$shown()?.value)), undefined);
		const v$running = __rt.memo("running", (__prev) => v$kept()?.filter((v$e) => __rt.eq(v$e?.savedAt, null))?.map((v$e) => ({
			"id": v$e?.id,
			"op": v$e?.op
		})), undefined);
		const v$refreshError = __rt.memo("refreshError", (__prev) => v$refused()?.asked > v$asks()?.place(v$shown()) ? v$refused()?.message : "", undefined);
		__rt.effect(1, () => [v$asks()?.place(v$shown())], ($p) => __rt.untrack(() => {
			return __rt.untrack(() => __rt.snapshot(v$asks)?.see($p[0]));
		}));
		return __rt.lazy({
			"value": v$value,
			"running": v$running,
			"failed": v$failed,
			"refreshError": v$refreshError,
			"run": () => v$run,
			"reload": () => v$reload,
			"dismiss": () => v$dismiss
		}, [
			"value",
			"running",
			"failed",
			"refreshError",
			"run",
			"reload",
			"dismiss"
		], [
			"value",
			"running",
			"failed",
			"refreshError",
			"run",
			"reload",
			"dismiss"
		]);
	}
	return { "createEdits": v$createEdits };
}

//# sourceMappingURL=index.js.map
