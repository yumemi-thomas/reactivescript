import type { OnMessageCB, TBroadcastChannelInstance } from "./broadcast-channel.js";
type Shared = Pick<TBroadcastChannelInstance<any>, "onMessageCBList" | "instanceCount">;
export function share<T>(
  name: string,
  release: (count: number, listeners: Shared["onMessageCBList"], id: Symbol) => Shared,
  receive?: OnMessageCB<T>,
): TBroadcastChannelInstance<T>["instance"];
