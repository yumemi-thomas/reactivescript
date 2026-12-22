// Autoplay starts during the call, as upstream's does: the player's clock and `playing` live in the JS host
// (favicon-platform.js `animate`/`animation`), so nothing waits on a queue. These pin what a caller can do at once and
// later: `playing` answers true at once, an immediate pause or dispose stops it, owner disposal stops it, and nothing
// restarts it afterwards (no timer, frame change or visibility change). The hydrating case (start once the page
// settles) is in test/hydration.mjs.
// Run in a fresh browser-condition process so the port detects a browser.
import assert from "node:assert/strict";
import { createRoot, createSignal, flush } from "solid-js";
import { JSDOM } from "jsdom";
const { window } = new JSDOM("<head></head>");
Object.assign(globalThis, { window, document: window.document, Event: window.Event });
const { makeFaviconAnimation, createFaviconAnimation } = await import("./favicon.mjs");

const frames = ["data:a", "data:b", "data:c"];
const later = ms => new Promise(resolve => setTimeout(resolve, ms));
const settle = async () => { await Promise.resolve(); flush(); };
const icons = () => document.head.querySelectorAll('link[rel="icon"]').length;
const visibility = hidden => {
  Object.defineProperty(document, "hidden", { configurable: true, value: hidden });
  document.dispatchEvent(new window.Event("visibilitychange"));
};

// makeFaviconAnimation: playing at once, frames advance.
{
  const anim = makeFaviconAnimation(frames, { interval: 5 });
  assert.equal(anim.playing, true, "make: not playing during the call");
  // three frames, 5 ms each: at any one moment frame 0 may be back, so wait until another one shows
  for (let i = 0; i < 400 && anim.frame === 0; i++) await later(1);
  assert.notEqual(anim.frame, 0, "make: the frames never advanced");
  anim.dispose();
  assert.equal(anim.playing, false);
  assert.equal(icons(), 0, "make: dispose left the link");
}
// An immediate pause stops it for good; a later play starts it again.
{
  const anim = makeFaviconAnimation(frames, { interval: 5 });
  anim.pause();
  assert.equal(anim.playing, false);
  await settle();
  await later(30);
  assert.equal(anim.playing, false, "make: restarted after an immediate pause");
  assert.equal(anim.frame, 0);
  anim.play();
  assert.equal(anim.playing, true);
  anim.dispose();
}
// An immediate dispose: never restarts, and play is refused afterwards.
{
  const anim = makeFaviconAnimation(frames, { interval: 5 });
  anim.dispose();
  await settle();
  await later(30);
  assert.equal(anim.playing, false);
  assert.equal(anim.frame, 0);
  anim.play();
  assert.equal(anim.playing, false, "make: play after dispose");
}
// createFaviconAnimation: playing() at once, inside a root.
{
  let anim;
  const dispose = createRoot(dispose => { anim = createFaviconAnimation(frames, { interval: 5 }); return dispose; });
  flush();
  assert.equal(anim.playing(), true, "create: not playing during setup");
  for (let i = 0; i < 400 && anim.frame() === 0; i++) { await later(1); flush(); }
  assert.notEqual(anim.frame(), 0, "create: the frames never advanced");
  dispose();
  flush();
  assert.equal(anim.playing(), false, "create: owner disposal left it playing");
  assert.equal(icons(), 0, "create: owner disposal left the link");
  const frame = anim.frame();
  await later(30);
  flush();
  assert.equal(anim.frame(), frame, "create: ticked after disposal");
}
// An immediate pause in setup wins; an owner disposed in setup leaves nothing running.
{
  let anim;
  const dispose = createRoot(dispose => {
    anim = createFaviconAnimation(frames, { interval: 5 });
    anim.pause();
    return dispose;
  });
  await settle();
  await later(30);
  flush();
  assert.equal(anim.playing(), false, "create: immediate pause lost");
  assert.equal(anim.frame(), 0);
  dispose();
  let early;
  createRoot(dispose => { early = createFaviconAnimation(frames, { interval: 5 }); dispose(); });
  await later(30);
  flush();
  assert.equal(early.playing(), false, "create: an owner disposed in setup left it playing");
  assert.equal(early.frame(), 0);
  assert.equal(icons(), 0);
}
// No late restart after disposal: a frame change and a visibility round trip do nothing.
{
  const [list, setList] = createSignal(frames, { ownedWrite: true });
  let anim;
  const dispose = createRoot(dispose => { anim = createFaviconAnimation(list, { interval: 5 }); return dispose; });
  flush();
  visibility(true);
  flush();
  assert.equal(anim.playing(), false, "create: hidden tab still playing");
  dispose();
  visibility(false);
  setList(["data:x", "data:y"]);
  flush();
  await later(30);
  flush();
  assert.equal(anim.playing(), false, "create: restarted after disposal");
  assert.equal(icons(), 0);
}
// Hidden before a manual pause: showing the tab again does not resume what the caller paused.
{
  let anim;
  const dispose = createRoot(dispose => { anim = createFaviconAnimation(frames, { interval: 5 }); return dispose; });
  anim.pause();
  visibility(true);
  visibility(false);
  flush();
  assert.equal(anim.playing(), false);
  dispose();
}
console.log("favicon autoplay ok");
