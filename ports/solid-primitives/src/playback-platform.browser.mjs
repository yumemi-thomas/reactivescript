// Drive real media elements without a network source or codec dependency.
function player(tag) {
  return {
    what: tag + " forwards events only to live registrations and pauses when disposed",
    exercise(invoke, h) {
      const el = document.createElement(tag);
      let calls = 0, pauses = 0;
      const original = el.pause;
      el.pause = function () { pauses++; original.call(this); };
      function progress(event) {
        h.assert(this === el && event.target === el, "lost the event receiver");
        calls++;
      }
      const [value, first] = invoke(el, { progress });
      const [, second] = invoke(el, { progress });
      h.assert(value === el && !calls, "wrong player or synchronous delivery");
      first();
      el.dispatchEvent(new Event("progress"));
      h.assert(calls === 1, "disposing one registration removed another");
      second();
      el.dispatchEvent(new Event("progress"));
      h.assert(calls === 1 && pauses === 2, "listener survived disposal or player was not paused");
    },
  };
}
export const probes = {
  audio: player("audio"),
  video: player("video"),
  configure: {
    what: "applies volume and playback rate to the supplied video without retaining listeners",
    exercise(invoke, h) {
      const el = document.createElement("video");
      const result = invoke(el, { volume: 0.25, playbackRate: 1.5 });
      h.assert(result === el && el.volume === 0.25 && el.playbackRate === 1.5, "media settings were lost");
      invoke(el, { volume: 0 });
      h.assert(el.volume === 0 && el.playbackRate === 1.5, "partial settings changed another option");
    },
  },
  observe: {
    what: "media events reach each owner until its cleanup, even with a shared callback",
    exercise(invoke, h) {
      const el = document.createElement("video");
      let calls = 0;
      const handlers = { playing: () => { calls++; } };
      const mount = () => h.root(stop => { invoke(el, handlers); return stop; });
      const first = mount(), second = mount();
      h.assert(!calls, "synchronous delivery");
      first();
      el.dispatchEvent(new Event("playing"));
      h.assert(calls === 1, "disposing one owner removed another owner's listener");
      second();
      el.dispatchEvent(new Event("playing"));
      h.assert(calls === 1, "listener survived owner disposal");
    },
  },
};
