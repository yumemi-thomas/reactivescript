import { createSignal, onCleanup } from "solid-js";
import { isServer } from "@solidjs/web";

export function connect({ accelerationFor }) {
  // accelerometer
  const OWNED_WRITE = { ownedWrite: true };
  const makeAccelerometer = (onChange, options = {}) => {
    const { includeGravity = false, interval = 100 } = options;
    let throttled = false;
    const handler = (e) => {
      if (throttled) return;
      throttled = true;
      setTimeout(() => {
        throttled = false;
      }, interval);
      onChange(accelerationFor(includeGravity, e));
    };
    addEventListener("devicemotion", handler);
    return () => removeEventListener("devicemotion", handler);
  };
  const createAccelerometer = (includeGravity = false, interval = 100) => {
    if (isServer) return () => ({ x: 0, y: 0, z: 0 });
    const [acceleration, setAcceleration] = createSignal(undefined, OWNED_WRITE);
    const cleanup = makeAccelerometer((acc) => setAcceleration(acc), { includeGravity, interval });
    onCleanup(cleanup);
    return acceleration;
  };

  // gyroscope
  const OWNED_WRITE2 = { ownedWrite: true };
  const makeGyroscope = (onChange, options = {}) => {
    const { interval = 100 } = options;
    let throttled = false;
    const handler = (e) => {
      if (throttled) return;
      throttled = true;
      setTimeout(() => {
        throttled = false;
      }, interval);
      onChange({
        alpha: e.alpha ?? 0,
        beta: e.beta ?? 0,
        gamma: e.gamma ?? 0,
      });
    };
    addEventListener("deviceorientation", handler);
    return () => removeEventListener("deviceorientation", handler);
  };
  const createGyroscope = (interval = 100) => {
    if (isServer) return { alpha: 0, beta: 0, gamma: 0 };
    const [alpha, setAlpha] = createSignal(0, OWNED_WRITE2);
    const [beta, setBeta] = createSignal(0, OWNED_WRITE2);
    const [gamma, setGamma] = createSignal(0, OWNED_WRITE2);
    const cleanup = makeGyroscope(
      (o) => {
        setAlpha(o.alpha);
        setBeta(o.beta);
        setGamma(o.gamma);
      },
      { interval },
    );
    onCleanup(cleanup);
    return {
      get alpha() {
        return alpha();
      },
      get beta() {
        return beta();
      },
      get gamma() {
        return gamma();
      },
    };
  };

  // sensor
  const OWNED_WRITE3 = { ownedWrite: true };
  const makeSensor = (SensorClass, onChange, options) => {
    let sensor;
    try {
      sensor = new SensorClass(options);
    } catch {
      return null;
    }
    const handleReading = () => onChange(sensor);
    sensor.addEventListener("reading", handleReading);
    sensor.start();
    return () => {
      sensor.removeEventListener("reading", handleReading);
      sensor.stop();
    };
  };
  const createSensor = (SensorClass, options) => {
    if (isServer) return () => undefined;
    const [sensor, setSensor] = createSignal(undefined, {
      ...OWNED_WRITE3,
      equals: false,
    });
    const cleanup = makeSensor(SensorClass, (s) => setSensor(s), options);
    if (cleanup) onCleanup(cleanup);
    return sensor;
  };

  // compass
  const OWNED_WRITE4 = { ownedWrite: true };
  const makeCompass = (onChange, options) => {
    if (!("Magnetometer" in globalThis)) return null;
    return makeSensor(
      globalThis.Magnetometer,
      (s) => onChange({ x: s.x ?? 0, y: s.y ?? 0, z: s.z ?? 0 }),
      options,
    );
  };
  const createCompass = (options) => {
    if (isServer) return { x: 0, y: 0, z: 0 };
    const [x, setX] = createSignal(0, OWNED_WRITE4);
    const [y, setY] = createSignal(0, OWNED_WRITE4);
    const [z, setZ] = createSignal(0, OWNED_WRITE4);
    const cleanup = makeCompass((r) => {
      setX(r.x);
      setY(r.y);
      setZ(r.z);
    }, options);
    if (cleanup) onCleanup(cleanup);
    return {
      get x() {
        return x();
      },
      get y() {
        return y();
      },
      get z() {
        return z();
      },
    };
  };

  // battery
  const OWNED_WRITE5 = { ownedWrite: true };
  const makeBattery = (onChange) => {
    let disposed = false;
    let removeFn;
    if (typeof navigator !== "undefined" && "getBattery" in navigator) {
      navigator.getBattery().then((battery) => {
        if (disposed) return;
        const update = () =>
          onChange({
            charging: battery.charging,
            chargingTime: battery.chargingTime,
            dischargingTime: battery.dischargingTime,
            level: battery.level,
          });
        update();
        const events = ["chargingchange", "chargingtimechange", "dischargingtimechange", "levelchange"];
        events.forEach((e) => battery.addEventListener(e, update));
        removeFn = () => events.forEach((e) => battery.removeEventListener(e, update));
      });
    }
    return () => {
      disposed = true;
      removeFn?.();
    };
  };
  const createBattery = () => {
    if (isServer) return () => ({ charging: false, chargingTime: 0, dischargingTime: 0, level: 1 });
    const [reading, setReading] = createSignal(undefined, OWNED_WRITE5);
    const cleanup = makeBattery((r) => setReading(r));
    onCleanup(cleanup);
    return reading;
  };
  return {
    createAccelerometer,
    createBattery,
    createCompass,
    createGyroscope,
    createSensor,
    makeAccelerometer,
    makeBattery,
    makeCompass,
    makeGyroscope,
    makeSensor,
  };
}

export { instantiate as startMakeAccelerometer } from "./instantiate.js";
