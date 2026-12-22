// packages/solid-router/src/scroll-restoration.tsx of TanStack Router at 6625031e4a7bd0995710805feda7765b7bf0a403 (@tanstack/solid-router 2.0.0-rc.12): types removed
// and JSX compiled by build.mjs. Do not edit.
import { createComponent as _$createComponent } from "@solidjs/web";
import { getScrollRestorationScriptForRouter } from "@tanstack/router-core/scroll-restoration-script";
import { useRouter } from "../rx.js";
import { ScriptOnce } from "../rx.js";
function ScrollRestoration() {
	const router = useRouter();
	const script = getScrollRestorationScriptForRouter(router);
	if (!script) {
		return null;
	}
	return _$createComponent(ScriptOnce, { children: script });
}
export { ScrollRestoration };
