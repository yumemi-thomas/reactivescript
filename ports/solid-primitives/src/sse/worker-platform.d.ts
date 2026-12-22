import type { SSESourceHandle, SSEReadyStateValue } from "../contracts/sse/index.js";
export function endpoint(): {
  id: string;
  handle: SSESourceHandle;
  bind(close: VoidFunction): void;
  state(value: SSEReadyStateValue): void;
  emit(type: string): Event;
  emit(type: string, data: string): MessageEvent;
};
export function keys(obj: object): string[];
