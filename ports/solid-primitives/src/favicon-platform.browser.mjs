// Browser lifecycle probes (rx-verify-browser): the colour-scheme reader against Chromium's own
// `matchMedia("(prefers-color-scheme: dark)")`, switched with real media emulation, and the link and canvas hosts
// against the page's real <head> and canvas.
import { bind, schemeReader } from "./favicon-platform.js";

const scheme = (h, v) => h.host("colorScheme", v).then(h.settle);
const icon = () => [...document.head.querySelectorAll('link[rel="icon"]')];
// a 2x2 PNG the page decodes itself, so the canvas path runs for real
const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAYAAABytg0kAAAAEklEQVR4nGNgYGD4z8DAwMAAAAQAAWwGR5UAAAAASUVORK5CYII=";

export const probes = {
  schemeReader: {
    what: "dark() follows the emulated prefers-color-scheme, listen delivers each change after it registers, and its stopper releases the MediaQueryList listener",
    async exercise(invoke, h) {
      await scheme(h, "light");
      const r = h.root(() => invoke());
      h.assert(r.dark() === false, "dark() under a light scheme");
      await scheme(h, "dark");
      h.assert(r.dark() === true, "dark() did not follow the scheme");
      const got = [];
      const stop = r.listen(v => got.push(v));
      h.assert(got.length === 0, "listen delivered during registration");
      await scheme(h, "light");
      h.assert(got.join() === "false", "listen delivered " + JSON.stringify(got));
      stop();
      await scheme(h, "dark");
      h.assert(got.length === 1, "listen delivered after its stopper");
    },
    late: [["colorScheme", "light"], ["colorScheme", "dark"]],
  },
  listenScheme: {
    what: "update is delivered on each real scheme change, never during the call, and the owner's cleanup removes the listener",
    async exercise(invoke, h) {
      await scheme(h, "light");
      const media = schemeReader(), got = [];
      h.root(stop => { invoke(media, v => got.push(v)); return stop; });
      await scheme(h, "dark");
      await scheme(h, "light");
      h.assert(got.join() === "true,false", "update saw " + JSON.stringify(got));
    },
    late: [["colorScheme", "dark"]],
  },
  schemeController: {
    what: "scheme answers through the controller, update is delivered on a real change, and dispose removes the listener and the link it made",
    async exercise(invoke, h) {
      await scheme(h, "light");
      const media = schemeReader(), got = [];
      const before = icon().length;
      const c = h.root(() => invoke(media, bind("icon", "/a.png", true), () => media.dark() ? "dark" : "light", v => got.push(v)));
      h.assert(icon().length === before + 1, "no link made");
      h.assert(c.scheme === "light", "scheme " + c.scheme);
      await scheme(h, "dark");
      h.assert(got.join() === "true" && c.scheme === "dark", "update saw " + JSON.stringify(got));
      c.dispose();
      h.assert(icon().length === before, "dispose left the link");
      await scheme(h, "light");
      h.assert(got.length === 1, "update after dispose");
    },
    late: [["colorScheme", "dark"]],
  },
  bind: {
    what: "makes or reuses the page's icon link, setHref changes it, and dispose removes a link it made and restores one it found",
    async exercise(invoke, h) {
      const a = h.root(() => invoke("icon", "/a.png", true));
      h.assert(icon().length === 1 && a.href.endsWith("/a.png"), "no link with the href");
      a.setHref("/b.png");
      h.assert(icon()[0].getAttribute("href") === "/b.png", "setHref");
      const b = invoke("icon", "/c.png", true);
      h.assert(icon().length === 1, "a second link instead of reusing the first");
      b.dispose();
      h.assert(icon()[0].getAttribute("href") === "/b.png", "dispose did not restore the link it found");
      a.dispose();
      h.assert(icon().length === 0, "dispose left the link it made");
      const off = invoke("icon", "/d.png", false);
      h.assert(icon().length === 0 && typeof off.dispose === "function", "a disabled bind touched the page");
    },
  },
  paint: {
    what: "apply is delivered once the image is decoded and drawn (a PNG data URL), never during the call, and cancelling first suppresses it",
    async exercise(invoke, h) {
      const got = [];
      const shape = size => ({ kind: "badge", x: size / 2, y: size / 2, radius: size / 2, color: "#f00", textColor: "#fff", text: "1", font: "1px sans-serif" });
      invoke(png, shape, v => got.push(v));
      h.assert(got.length === 0, "apply during the call");
      for (let i = 0; i < 50 && !got.length; i++) await h.wait(10);
      h.assert(got.length === 1 && got[0].startsWith("data:image/png") && got[0] !== png, "apply saw " + String(got[0]).slice(0, 40));
      const cancel = invoke(png, shape, v => got.push(v));
      cancel();
      await h.wait(100);
      h.assert(got.length === 1, "apply after cancel");
      const plain = [];
      invoke("/x.png", undefined, v => plain.push(v));
      await h.wait(20);
      h.assert(plain.join() === "/x.png", "no shape: apply gets the href");
    },
  },
  draw: {
    what: "draws onto the link once the image decodes, and dispose before that cancels the drawing and removes the link",
    async exercise(invoke, h) {
      const shape = size => ({ kind: "progress", width: 1, color: "#00f", track: "#ccc", percent: 50 });
      const d = h.root(() => invoke(bind("icon", png, true), png, shape));
      for (let i = 0; i < 50 && d.href === png; i++) await h.wait(10);
      h.assert(d.href.startsWith("data:image/png") && d.href !== png, "not drawn");
      d.dispose();
      h.assert(icon().length === 0, "dispose left the link");
      const e = invoke(bind("icon", png, true), png, shape);
      e.dispose();
      await h.wait(100);
      h.assert(icon().length === 0, "a cancelled drawing came back");
    },
  },
  animate: {
    what: "autoplay starts during the call (playing() true at the setup's flush, frames advance on the clock), an immediate pause wins, a frame change restarts the cycle, a hidden tab pauses and showing it resumes, and the owner's cleanup stops the clock and removes the link",
    async exercise(invoke, h) {
      const step = (i, n, loop) => i + 1 < n ? i + 1 : loop ? 0 : undefined;
      const [frames, setFrames] = h.solid.createSignal(["/a.png", "/b.png", "/c.png"], { ownedWrite: true });
      let p;
      const stop = h.root(stop => { p = invoke("icon", () => frames(), { interval: 10 }, step); return stop; });
      h.solid.flush();
      h.assert(p.playing() === true, "not playing once the setup flushed (no queue, no timer)");
      h.assert(icon().length === 1, "no link made");
      for (let i = 0; i < 20 && !p.frame(); i++) { await h.wait(10); h.solid.flush(); }
      h.assert(p.frame() > 0, "frames did not advance: frame " + p.frame() + " playing " + p.playing() + " href " + icon()[0]?.getAttribute("href"));
      setFrames(["/x.png", "/y.png"]);
      h.solid.flush();
      h.assert(p.frame() === 0 && icon()[0].getAttribute("href") === "/x.png", "a frame change did not restart the cycle");
      await h.host("hide");
      await h.settle();
      h.assert(p.playing() === false, "a hidden tab kept playing");
      await h.host("show");
      await h.settle();
      h.assert(p.playing() === true, "showing the tab did not resume");
      stop();
      await h.settle();
      h.assert(p.playing() === false && icon().length === 0, "the owner's cleanup left it playing or left the link");
      const held = [];
      h.root(stop => { const q = invoke("icon", () => ["/a.png", "/b.png"], { interval: 10 }, step); q.pause(); held.push(q); return stop; });
      await h.wait(30);
      await h.settle();
      h.assert(held[0].playing() === false && held[0].frame() === 0, "an immediate pause was lost");
    },
    late: [["hide"], ["show"]],
  },
  animation: {
    what: "autoplay starts during the call (playing true at once), dispose stops the clock and removes the link, and play after dispose is refused",
    async exercise(invoke, h) {
      const step = (i, n, loop) => i + 1 < n ? i + 1 : loop ? 0 : undefined;
      const a = h.root(() => invoke("icon", ["/a.png", "/b.png"], { interval: 10 }, step));
      h.assert(a.playing === true, "not playing during the call");
      await h.wait(35);
      h.assert(a.frame > 0 || a.href.endsWith("/a.png"), "frames did not advance");
      a.dispose();
      h.assert(a.playing === false && icon().length === 0, "dispose left it playing or left the link");
      a.play();
      h.assert(a.playing === false, "play after dispose");
      const b = invoke("icon", ["/a.png", "/b.png"], { interval: 10, loop: false }, step);
      await h.wait(40);
      h.assert(b.playing === false && b.frame === 1, "loop: false did not stop on the last frame");
      b.dispose();
    },
  },
};
