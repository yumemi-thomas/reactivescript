type Seed = Omit<GeolocationCoordinates, "toJSON">;
type Result = [() => Promise<GeolocationCoordinates>, VoidFunction];
type Failure = GeolocationPositionError | null;
type Write = (value: GeolocationCoordinates | undefined, error: Failure) => void;
export const sin: typeof Math.sin, cos: typeof Math.cos, radians: number, infinite: number;
export function arc(x: number): number;
export function once(options: PositionOptions): Result;
export function query(options: () => PositionOptions, initial?: Seed): Result;
export function manual(options: PositionOptions): [{ location: GeolocationCoordinates | null; error: Failure }, VoidFunction];
export function start(write: Write, options: PositionOptions): VoidFunction;
export function state(initial?: Seed): {
  raw(): GeolocationCoordinates | undefined; location(): GeolocationCoordinates; error(): Failure; write: Write;
};
