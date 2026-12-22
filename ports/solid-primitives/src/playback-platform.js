import { onCleanup } from "solid-js";
import { isServer } from "@solidjs/web";

export function setVideoSrc(el, src) {
  if (typeof src === "string") {
    el.srcObject = null;
    el.src = src;
  } else {
    el.src = "";
    el.srcObject = src ?? null;
  }
}
export function setAudioSrc(el, src) {
  if (typeof src === "string") el.src = src;
  else el.srcObject = src ?? null;
}

function bind(player, handlers) {
  // Two owners can observe the same player with the same callback. Give each
  // subscription its own listener so disposing one cannot silence the other.
  const entries = Object.entries(handlers ?? {}).map(([event, fn]) =>
    [event, typeof fn === "function" ? function (e) { fn.call(this, e); } : fn]);
  for (const [event, fn] of entries) player.addEventListener(event, fn);
  return () => {
    for (const [event, fn] of entries) player.removeEventListener(event, fn);
  };
}
export function observe(player, handlers) {
  if (!isServer) onCleanup(bind(player, handlers));
}

function mount(player, handlers) {
  const remove = bind(player, handlers);
  return [player, () => { player.pause(); remove(); }];
}
export function audio(src, handlers) {
  if (isServer) return [{}, () => {}];
  const el = src instanceof HTMLAudioElement ? src : new Audio();
  if (el !== src) setAudioSrc(el, src);
  return mount(el, handlers);
}
export function video(src, handlers, options) {
  if (isServer) return [{}, () => {}];
  const el = src instanceof HTMLVideoElement ? src : document.createElement("video");
  if (el !== src) setVideoSrc(el, src);
  if (options?.autoPlay !== undefined) el.autoplay = options.autoPlay;
  for (const key of ["loop", "muted", "preload"]) {
    if (options?.[key] !== undefined) el[key] = options[key];
  }
  return mount(el, handlers);
}
export function configure(el, options) {
  if (!isServer) {
    if (options?.volume !== undefined) el.volume = options.volume;
    if (options?.playbackRate !== undefined) el.playbackRate = options.playbackRate;
  }
  return el;
}
export function seekTo(el, time) {
  if (el.fastSeek) el.fastSeek(time);
  else el.currentTime = time;
}
export function setProperty(el, key, value) {
  if (!isServer) el[key] = value;
}
export function playMedia(el) {
  return isServer ? Promise.resolve() : el.play();
}

export function frames(el, callback) {
  let id;
  function frame(now, data) {
    id = el.requestVideoFrameCallback(frame);
    callback(now, data);
  }
  id = el.requestVideoFrameCallback(frame);
  return () => el.cancelVideoFrameCallback(id);
}
