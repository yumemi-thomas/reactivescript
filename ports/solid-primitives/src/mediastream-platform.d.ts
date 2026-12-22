export function acquire(options: MediaStreamConstraints, display: boolean, publish: (value: MediaStream) => void): VoidFunction;
export function muteTracks(stream: MediaStream | undefined, muted: boolean): void;
export function requestPermission(options: MediaStreamConstraints): Promise<void>;
export function meter(sample: (level: number) => void): { initial: number; attach: (stream: MediaStream) => VoidFunction; stop: VoidFunction };
