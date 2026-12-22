// Registration is synchronous. Updates must arrive later, until the caller stops them.
export const probes = {
  startMakeAutoUpdate: {
    what: "window scroll and resize deliver updates until the disposer removes listeners, the frame loop and the resize observer",
    async exercise(invoke, h) {
      const anchor = document.createElement("button");
      const panel = document.createElement("div");
      document.body.append(anchor, panel);
      let calls = 0;
      const stop = h.root(() => invoke(anchor, panel, () => { calls++; }, { animationFrame: true }));
      h.assert(calls === 0, "registration called update immediately");
      for (const event of ["scroll", "resize"]) {
        const before = calls;
        window.dispatchEvent(new Event(event));
        h.assert(calls === before + 1, event + " did not deliver one update");
      }
      await h.settle();
      stop();
      stop();
      const stopped = calls;
      window.dispatchEvent(new Event("scroll"));
      window.dispatchEvent(new Event("resize"));
      panel.style.width = "75px";
      await h.settle();
      h.assert(calls === stopped, "update ran after disposal");
      anchor.remove();
      panel.remove();
    },
  },
};
