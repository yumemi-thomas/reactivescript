import { isServer } from "@solidjs/web";

const noop = () => {};
function stop(stream) {
  for (const track of stream.getTracks()) track.stop();
}

export function muteTracks(stream, muted) {
  if (stream) for (const track of stream.getTracks()) track.enabled = !muted;
}

// getUserMedia and getDisplayMedia cannot cancel the browser prompt. Keep
// the eventual tracks under the same disposer as an already active stream.
export function acquire(options, display, publish) {
  let active = true, current;
  async function request() {
    const devices = navigator.mediaDevices;
    const stream = await (display ? devices.getDisplayMedia(options) : devices.getUserMedia(options));
    if (!active) return stop(stream);
    current = stream;
    publish(stream);
  }
  request().catch(error => {
    if (active) console.error(error);
  });
  return () => {
    if (!active) return;
    active = false;
    if (current) stop(current);
    current = undefined;
  };
}

export async function requestPermission(options) {
  if (isServer || !navigator.mediaDevices?.getUserMedia) return;
  stop(await navigator.mediaDevices.getUserMedia(options));
}

export function meter(sample) {
  if (isServer) return { initial: 0, attach: () => noop, stop: noop };
  const context = new AudioContext();
  const analyser = context.createAnalyser();
  Object.assign(analyser, { fftSize: 128, minDecibels: -60, maxDecibels: -10, smoothingTimeConstant: 0.8 });
  const buffer = new Uint8Array(analyser.frequencyBinCount);
  let closed = false, detach = noop;
  function read() {
    analyser.getByteFrequencyData(buffer);
    return Math.sqrt(buffer.reduce((sum, n) => sum + n * n, 0) / buffer.length) << 2;
  }
  const tick = () => {
    if (closed) return;
    frame = requestAnimationFrame(tick);
    sample(read());
  };
  const initial = read();
  let frame = requestAnimationFrame(tick);
  return {
    initial,
    attach(stream) {
      if (closed) return noop;
      context.resume();
      const source = context.createMediaStreamSource(stream);
      source.connect(analyser);
      const release = () => {
        if (detach !== release) return;
        detach = noop;
        source.disconnect();
      };
      detach = release;
      return release;
    },
    stop() {
      if (closed) return;
      closed = true;
      cancelAnimationFrame(frame);
      detach();
      if (context.state !== "closed") context.close();
    },
  };
}
