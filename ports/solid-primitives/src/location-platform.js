import { createSignal, NotReadyError } from "solid-js";
import { isServer } from "@solidjs/web";

export const radians = Math.PI / 180, infinite = Infinity;
export const { sin, cos } = Math;
export const arc = value => 2 * Math.atan2(Math.sqrt(value), Math.sqrt(Math.max(0, 1 - value)));
const unavailable = "Geolocation is not available on the server.";
const noop = () => {};
const asCoordinates = seed => seed && { ...seed, toJSON() { return this; } };
const pending = () => { throw new NotReadyError(isServer ? unavailable : "Waiting for first GPS fix"); };
function locate(options) {
  return new Promise((resolve, reject) => {
    if (isServer) return reject(new Error(unavailable));
    if (!navigator.geolocation) return reject(new Error("Geolocation is not supported."));
    navigator.geolocation.getCurrentPosition(
      result => resolve(result.coords),
      error => reject(Object.assign(new Error(error.message), error)),
      options,
    );
  });
}
export function once(options) {
  let active = true;
  return [() => active ? locate(options) : new Promise(noop), () => { active = false; }];
}
export function query(options, initial) {
  const seed = asCoordinates(initial);
  if (isServer) return [seed ? () => Promise.resolve(seed) : pending, noop];
  const [read, invalidate] = createSignal(0);
  return [() => { read(); return locate(options()); }, () => invalidate(value => value + 1)];
}
export function start(write, options) {
  if (isServer) return noop;
  const gps = navigator.geolocation;
  let active = true;
  const id = gps.watchPosition(
    result => { if (active) write(result.coords, null); },
    error => { if (active) write(undefined, error); },
    options,
  );
  return () => {
    if (active) gps.clearWatch(id);
    active = false;
  };
}
export function manual(options) {
  const view = { location: null, error: null };
  return [view, start((value, error) => {
    view.location = value ?? null;
    view.error = error;
  }, options)];
}
export function state(initial) {
  const [raw, setRaw] = createSignal(asCoordinates(initial));
  const [error, setError] = createSignal(null);
  return {
    raw, error, location: () => raw() ?? pending(),
    write(value, failure) {
      if (value) setRaw(value);
      setError(failure);
    },
  };
}
