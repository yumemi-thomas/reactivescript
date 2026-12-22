type Schedule = { pattern: number | number[]; interval?: number };
export function supported(): boolean;
export function manual(schedule: Schedule): [VoidFunction, VoidFunction];
export function observe<T>(read: () => T, schedule: (value: T) => Schedule, refresh?: () => number | number[]): { active: () => boolean; start: VoidFunction; stop: VoidFunction; supported: boolean };
