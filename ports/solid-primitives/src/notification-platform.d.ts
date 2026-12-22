export function connect(bindings: object): typeof import("./contracts/notification/index.js");

export { instantiate as startMakeNotification, instantiate as startCreateNotification, instantiate as startCreateNotificationPermission } from "./instantiate.js";
