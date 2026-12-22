// Preserve the accessor itself across the RX module boundary, including SSR.
export const output = read => read;

export function frames(tick) {
  const start = performance.now();
  let frame, active = true;
  function resume() {
    if (!active || frame !== undefined) return;
    frame = requestAnimationFrame(time => {
      frame = undefined;
      if (active) tick(time - start, resume);
    });
  }
  resume();
  return () => {
    active = false;
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = undefined;
  };
}
