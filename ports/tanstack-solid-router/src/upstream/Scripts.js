// packages/solid-router/src/Scripts.tsx of TanStack Router at 6625031e4a7bd0995710805feda7765b7bf0a403 (@tanstack/solid-router 2.0.0-rc.12): types removed
// and JSX compiled by build.mjs. Do not edit.
import { createComponent as _$createComponent } from "@solidjs/web";
import * as Solid from "solid-js";
import { NoHydration } from "@solidjs/web";
import { composeSsrBodyScripts, getSsrBodyScriptParts, replaceEqualDeep } from "@tanstack/router-core";
import { isServer } from "@tanstack/router-core/isServer";
import { Asset } from "../rx.js";
import { useRouter } from "../rx.js";
const Scripts = () => {
	const router = useRouter();
	const nonce = router.options.ssr?.nonce;
	const scripts = Solid.createMemo((previous) => {
		const next = composeSsrBodyScripts(getSsrBodyScriptParts(router.stores.matches.get(), router.ssr?.manifest, nonce));
		return previous ? replaceEqualDeep(previous, next) : next;
	});
	const initialHydrationScripts = (isServer ?? router.isServer) && router.serverSsr ? router.serverSsr.takeInitialHydrationScriptTags() : void 0;
	const tags = () => initialHydrationScripts ? composeSsrBodyScripts([scripts(), []], initialHydrationScripts) : scripts();
	return _$createComponent(NoHydration, { get children() {
		return _$createComponent(Solid.For, {
			get each() {
				return tags();
			},
			children: (asset) => _$createComponent(Asset, asset)
		});
	} });
};
export { Scripts };
