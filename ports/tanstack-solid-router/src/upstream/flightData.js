// packages/solid-router/src/flightData.ts of TanStack Router at 6625031e4a7bd0995710805feda7765b7bf0a403 (@tanstack/solid-router 2.0.0-rc.12): types removed
// and JSX compiled by build.mjs. Do not edit.
import { REVALIDATE_HEADER } from "@solidjs/web";
import {
  REDIRECT_HEADER,
  decodeRedirectHeaderValue,
  subscribeFlightData
} from "@solidjs/web/server-functions";
function setupFlightDataConsumer(router) {
  return subscribeFlightData(
    (_data, { response }) => applyResponseMetadata(router, response)
  );
}
function applyResponseMetadata(router, response) {
  const carried = decodeRedirectHeaderValue(
    response.headers.get(REDIRECT_HEADER)
  );
  const declared = response.headers.get(REVALIDATE_HEADER);
  if (!carried && declared === null) return;
  const reload = declared === null || declared.split(",").some(Boolean);
  const target = carried ? new URL(carried.url) : void 0;
  const origin = router.options.origin ?? window.location.origin;
  if (target && target.origin !== origin) {
    router.navigate({ href: target.href, replace: true });
    return;
  }
  if (target) {
    router.navigate({
      href: target.pathname + target.search + target.hash,
      replace: true
    }).catch(console.error);
  }
  if (reload) router.invalidate().catch(console.error);
}
export {
  applyResponseMetadata,
  setupFlightDataConsumer
};
