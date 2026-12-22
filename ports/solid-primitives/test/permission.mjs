import makeModule from "@rx-ports/solid-primitives/permission";
import { createApp } from "@reactivescript/runtime";
export const { createPermission } = makeModule(createApp({ root: null }));
