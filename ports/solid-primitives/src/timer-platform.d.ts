import type { SignalOptions } from "solid-js";
type Delay = number | false;
type TimeoutSource = number | (() => Delay);
type Scheduler = (run: VoidFunction, ms: number) => number;
type Clock = { progress: number; started: number; delay: Delay; done: boolean; reconcile: boolean };
export function now(): number;
export function untracked(run: VoidFunction): void;
export function isTimeout(schedule: Scheduler): boolean;
export const interval: Scheduler;
export function milliseconds(delay: TimeoutSource | false): Delay;
export function clock(): { read(): Clock; write(value: Clock): void };
export function constantTimer(run: VoidFunction, timeout: number, schedule: Scheduler): VoidFunction;
export function managedTimer(run: VoidFunction, timeout: TimeoutSource, schedule: Scheduler): boolean;
export function arm(schedule: Scheduler, delay: number, first: number | null, once: boolean, tick: (reconciled: boolean) => void): VoidFunction;
export function derived<T>(sample: (prev: T | undefined) => T, options: SignalOptions<T> | undefined): () => T;

export const neverTime: number;
export function finite(value: number): boolean;
export function readDelay(value: TimeoutSource | false): Delay;
type Countdown = { phase: string; total: number; left: number; started: number; hidden: boolean };
export function countdown(
  run: VoidFunction,
  initial: Countdown,
  transition: (state: Countdown, command: string, now: number, delay: Delay) => Countdown,
  remaining: (state: Countdown, now: number) => number,
  options: { autoStart?: boolean; pauseWhenHidden?: boolean } | undefined,
): {
  start: VoidFunction; pause: VoidFunction; resume: VoidFunction; stop: VoidFunction;
  clear: VoidFunction; reset: VoidFunction; setDelay: (ms: Delay) => void;
  remaining: () => number; isActive: () => boolean; isPaused: () => boolean;
};
