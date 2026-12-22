import type { AnyPayload } from "../contracts/analytics/types.js";
export function forward(send: (payload: AnyPayload) => Promise<unknown>): (args: { payload: AnyPayload }) => void;
export function wrapData(send: (input: { data: AnyPayload }) => Promise<void>): (payload: AnyPayload) => Promise<void>;
