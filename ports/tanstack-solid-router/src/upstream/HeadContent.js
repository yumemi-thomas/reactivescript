// packages/solid-router/src/HeadContent.tsx of TanStack Router at 6625031e4a7bd0995710805feda7765b7bf0a403 (@tanstack/solid-router 2.0.0-rc.12): types removed
// and JSX compiled by build.mjs. Do not edit.
import { createComponent as _$createComponent } from "@solidjs/web";
import { HydrationScript, useHead } from "@solidjs/web";
import { toHeadTags, useTags } from "./headContentUtils.js";
function HeadContent(props) {
	const tags = useTags(props.assetCrossOrigin);
	useHead(() => toHeadTags(tags()));
	return _$createComponent(HydrationScript, {});
}
export { HeadContent };
