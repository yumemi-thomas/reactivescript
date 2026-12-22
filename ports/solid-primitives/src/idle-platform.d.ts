import type { IdleTimer, IdleTimerOptions, EventTypeName } from "./idle.js";
type Phase = "stopped" | "active" | "prompt" | "idle";
type Command = "start" | "stop" | "reset" | "activity" | "prompt" | "idle";
export function connect(options: IdleTimerOptions, events: EventTypeName[], idleMs: number, promptMs: number, rules: {
  transition(phase: Phase, command: Command): Phase | undefined;
  notice(phase: Phase, command: Command): string | undefined;
  allow(last: number, now: number): boolean;
}, publish: (phase: Phase) => void): Omit<IdleTimer, "isIdle" | "isPrompted">;
