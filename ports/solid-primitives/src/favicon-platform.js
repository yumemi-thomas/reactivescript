import { createEffect, createSignal, getOwner, onCleanup, onSettled, untrack } from "solid-js";
import { sharedConfig } from "solid-js/internal";
import { isServer, Dynamic } from "@solidjs/web";

const noop = () => {};

export function resolved(href) {
  if (isServer) return href;
  try {
    return new URL(href, document.baseURI).href;
  } catch {
    return href;
  }
}
export function bind(rel, href, enabled) {
  if (isServer || !enabled) return { href, setHref() {}, dispose() {} };
  let link = document.head.querySelector(`link[rel="${rel}"]`);
  const created = link == null;
  const previousHref = link?.getAttribute("href") ?? undefined;
  if (!link) {
    link = document.createElement("link");
    link.rel = rel;
    document.head.appendChild(link);
  }
  link.href = href;
  const el = link;
  return {
    get href() {
      return el.href;
    },
    setHref(next) {
      el.href = next;
    },
    dispose() {
      if (created) {
        el.remove();
      } else if (previousHref !== undefined) {
        el.href = previousHref;
      } else {
        el.removeAttribute("href");
      }
    },
  };
}

export function Link(props) {
  return Dynamic({
    component: "link",
    get rel() {
      return props.rel ?? "icon";
    },
    get href() {
      return props.href;
    },
  });
}
function loadImage(src) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`favicon: failed to load image "${src}"`));
    img.src = src;
  });
}
async function drawBaseIcon(href) {
  let img;
  try {
    img = await loadImage(href);
  } catch {
    return undefined;
  }
  const size = img.naturalWidth || img.naturalHeight || 32;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) return undefined;
  ctx.clearRect(0, 0, size, size);
  ctx.drawImage(img, 0, 0, size, size);
  return { canvas, ctx, size };
}

// The effect takes a hydration id in the browser, so the server makes one too (it reads and delivers nothing there),
// or every later key on the page misses.
export function watch(read, update) {
  if (isServer) createEffect(noop, noop);
  else createEffect(read, update, { defer: true });
}

// The favicon player. Its state (the clock, the frame, whether it plays) is the primitive's own (MO-10a), so autoplay
// starts during the call, as upstream's does: `playing` answers true at once, and fake timers drive it. `step` is the
// `.rx` frame rule. `play`, `pause` and `dispose` are actions for callers; nothing here calls a caller's handler.
//
// While the page hydrates, the player starts from the server's answer (frame 0, not playing), so a view of `frame` or
// `playing` is the text the server sent (10 SV-7c), and autoplay starts once the page settles. onSettled takes a
// hydration id on both sides, so the server takes it too. A pause or dispose made before then wins; an owner disposed
// first cancels it.
function player(rel, read, options, reactive, step) {
  const interval = options.interval ?? 200, autoplay = options.autoplay ?? true, loop = options.loop ?? true;
  let list = untrack(read);
  const hydrating = isServer || !!sharedConfig.hydrating;
  const owned = !!getOwner();
  const [frame, setFrame] = createSignal(0, { ownedWrite: true });
  const [playing, setPlaying] = createSignal(false, { ownedWrite: true });
  const link = bind(rel, list[0] ?? "", reactive || list.length > 0);
  let index = 0, stop, gone = isServer, held = false, resume = false;
  const pause = () => {
    stop?.();
    stop = undefined;
    setPlaying(false);
  };
  const tick = () => {
    const next = step(index, list.length, loop);
    if (next === undefined) return pause();
    index = next;
    setFrame(next);
    link.setHref(list[next]);
  };
  const play = () => {
    if (gone || stop || list.length <= 1) return;
    const id = setInterval(tick, interval);
    stop = () => clearInterval(id);
    setPlaying(true);
  };
  const dispose = () => {
    gone = true;
    pause();
    link.dispose();
  };
  const autostart = () => {
    if (!held && !gone) play();
  };
  if (reactive) {
    watch(read, items => {
      if (gone) return;
      list = items;
      index = 0;
      setFrame(0);
      link.setHref(items[0] ?? "");
      if (items.length <= 1) pause();
      else if (autoplay) play();
    });
  }
  if (autoplay && hydrating && (reactive || owned)) onSettled(() => { if (!isServer) autostart(); });
  if (!isServer) {
    if (reactive) {
      const change = () => {
        if (gone) return;
        if (document.hidden) {
          resume = !!stop;
          if (resume) pause();
        } else if (resume) {
          resume = false;
          play();
        }
      };
      document.addEventListener("visibilitychange", change);
      onCleanup(() => {
        document.removeEventListener("visibilitychange", change);
        dispose();
      });
    } else if (owned && hydrating) onCleanup(() => { held = true; });
    if (autoplay && !hydrating) autostart();
  }
  return {
    frame, playing, dispose,
    play() { if (!isServer) play(); },
    pause() { held = true; if (!isServer) pause(); },
    get href() { return link.href; },
    get index() { return index; },
    get running() { return !!stop; },
  };
}
export const animate = (rel, read, options, step) => player(rel, read, options, true, step);
// The make form answers plain getters over the same player.
export function animation(rel, frames, options, step) {
  const state = player(rel, () => frames, options, false, step);
  return {
    get href() { return state.href; },
    get frame() { return state.index; },
    get playing() { return state.running; },
    play: state.play, pause: state.pause, dispose: state.dispose,
  };
}
export function schemeReader() {
  const query = !isServer && window.matchMedia("(prefers-color-scheme: dark)");
  return {
    dark: () => !!query && query.matches,
    listen(update) {
      if (!query) return () => {};
      const change = event => update(event.matches);
      query.addEventListener("change", change);
      return () => query.removeEventListener("change", change);
    },
  };
}
export function listenScheme(media, update) {
  onCleanup(media.listen(update));
}
export function schemeController(media, link, scheme, update) {
  const clear = media.listen(update);
  return {
    get href() { return link.href; },
    get scheme() { return scheme(); },
    setHref: link.setHref,
    dispose() { clear(); link.dispose(); },
  };
}

async function render(href, shape) {
  if (!shape) return href;
  const base = await drawBaseIcon(href);
  if (!base) return href;
  const { ctx, canvas, size } = base;
  const style = shape(size);
  if (style.kind === "badge") {
    ctx.beginPath();
    ctx.arc(style.x, style.y, style.radius, 0, Math.PI * 2);
    ctx.fillStyle = style.color;
    ctx.fill();
    if (style.text !== undefined) {
      ctx.fillStyle = style.textColor;
      ctx.font = style.font;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(style.text, style.x, style.y);
    }
  } else {
    const radius = (size - style.width) / 2;
    ctx.lineWidth = style.width;
    ctx.lineCap = "round";
    ctx.strokeStyle = style.track;
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, radius, 0, Math.PI * 2);
    ctx.stroke();
    if (style.percent > 0) {
      const start = -Math.PI / 2;
      ctx.strokeStyle = style.color;
      ctx.beginPath();
      ctx.arc(size / 2, size / 2, radius, start, start + Math.PI * 2 * style.percent / 100);
      ctx.stroke();
    }
  }
  return canvas.toDataURL("image/png");
}
export function paint(href, shape, apply) {
  let stale = false;
  render(href, shape).then(url => { if (!stale) apply(url); }, () => {});
  return () => { stale = true; };
}
export function draw(link, href, shape) {
  if (isServer) return link;
  const cancel = paint(href, shape, link.setHref);
  return {
    get href() { return link.href; },
    setHref: link.setHref,
    dispose() { cancel(); link.dispose(); },
  };
}
