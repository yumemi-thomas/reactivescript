import { createEffect, untrack } from "solid-js";

export const indices = n => Array.from({ length: n }, (_, i) => i);
export const reverseList = list => list.slice().reverse();
export const batch = (els, keyframes, options) => els.map((el, i) => el.animate(keyframes, options[i]));
export function follow(el, style, options) {
  Object.assign(el.style, style);
  return el.animate([{ offsetDistance: "0%" }, { offsetDistance: "100%" }], options);
}
export function start(el, keyframes, options, kind) {
  if (kind === "plain") return el.animate(keyframes, options);
  if (kind === "scroll") {
    const { source, axis, ...rest } = options ?? {};
    return el.animate(keyframes, { ...rest, timeline: new ScrollTimeline({
      ...(source !== undefined && { source }), ...(axis !== undefined && { axis }),
    }) });
  }
  const { subject, axis, inset, rangeStart = "entry 0%", rangeEnd = "entry 100%", ...rest } = options ?? {};
  const timeline = new ViewTimeline({
    subject: subject ?? el, ...(axis !== undefined && { axis }), ...(inset !== undefined && { inset }),
  });
  return el.animate(keyframes, { rangeStart, rangeEnd, ...rest, timeline });
}

export { start as play, batch as playBatch, follow as playPath };
export const supported = kind =>
  kind === "scroll" ? typeof ScrollTimeline !== "undefined" :
  kind === "view" ? typeof ViewTimeline !== "undefined" : true;

export function visit(values, step) {
  let index = 0;
  const resume = () => {
    while (index < values.length && step(values[index++], resume)) {}
  };
  resume();
}

export const microtask = callback => queueMicrotask(callback);
export function observe(read, initial, apply) {
  if (initial) untrack(() => apply(true));
  createEffect(read, apply, { defer: true });
}
export function untilStopped(animation, callback) {
  let done = false;
  const detach = () => {
    done = true;
    animation.removeEventListener?.("finish", finish);
    animation.removeEventListener?.("cancel", finish);
  };
  const finish = () => {
    if (done) return;
    detach();
    callback();
  };
  animation.addEventListener("finish", finish, { once: true });
  animation.addEventListener("cancel", finish, { once: true });
  return () => {
    if (done) return;
    detach();
    animation.cancel();
  };
}
