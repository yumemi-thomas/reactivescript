// Browser lifecycle probes (rx-verify-browser): the key streams and registrations against trusted key presses that
// Chromium dispatches to the focused page (Playwright's keyboard), not synthetic events.
const held = (state, e) => ({ ...state, held: !e ? [] : e.type === "keydown" ? [...new Set([...state.held, e.key])] : state.held.filter(k => k !== e.key) });
const press = (h, key) => h.host("press", key).then(h.settle);
const empty = { held: [], records: [] };

export const probes = {
  eventStream: {
    fields: true,
    what: "the accessor reads each trusted keydown, then null after the event's turn; consumers share one window listener, released when the last owner is disposed",
    async exercise(invoke, h) {
      const seen = this.seen = [];
      const a = h.root(() => { const r = invoke(); h.solid.createRenderEffect(() => r(), v => { seen.push(v ? v.key : null); }); return r; });
      const b = h.root(() => invoke());
      h.assert(a === b, "two consumers got two streams");
      await h.host("down", "a");
      h.assert(seen.includes("a"), "keydown not read: " + JSON.stringify(seen));
      await h.host("up", "a");
      await h.settle();
      h.assert(seen[seen.length - 1] === null && a() === null, "not reset after the event: " + JSON.stringify(seen));
    },
    late: [["press", "b"]],
    after() { if (this.seen.includes("b")) throw new Error("read a key pressed after disposal"); },
  },
  keyStream: {
    fields: true,
    what: "advance sees each trusted keydown and keyup, and the accessor holds the keys down",
    async exercise(invoke, h) {
      let r;
      h.root(() => { r = invoke(empty, held); });
      await h.host("down", "Shift"); await h.host("down", "k"); await h.settle();
      h.assert(r().join() === "Shift,k", "held " + r().join());
      await h.host("up", "k"); await h.host("up", "Shift"); await h.settle();
      h.assert(r().length === 0, "released " + r().join());
    },
    late: [["press", "x"]],
  },
  intercept: {
    what: "handler is delivered for each trusted keydown on window, outside tracking, until the owner is disposed",
    async exercise(invoke, h) {
      const keys = [];
      h.root(stop => { invoke(true, e => { keys.push(e.key); }); return stop; });
      await press(h, "q"); await press(h, "w");
      h.assert(keys.join() === "q,w", "saw " + keys.join());
      h.root(stop => { invoke(false, () => { keys.push("disabled"); }); return stop; });
      await press(h, "e");
      h.assert(!keys.includes("disabled"), "a disabled intercept listened");
    },
    late: [["press", "z"]],
  },
  ordered: {
    what: "step sees each trusted key event, and callback fires when step says so, in the event's turn, outside tracking",
    async exercise(invoke, h) {
      const fired = [], steps = [];
      const step = (state, e) => { steps.push(e && e.type); const keys = held(state.keys, e); return { state: { ...state, keys }, prevent: false, fire: !!e && e.type === "keydown" && e.key === "Enter" }; };
      h.root(stop => { invoke(true, { keys: empty, sequence: [], blocked: false }, step, e => { fired.push(e.key); }); return stop; });
      await press(h, "a"); await press(h, "Enter");
      h.assert(fired.join() === "Enter", "fired " + fired.join());
      h.assert(steps.includes("keydown") && steps.includes("keyup"), "step saw " + steps.join());
    },
    late: [["press", "Enter"]],
  },
  registry: {
    what: "a registered shortcut's handler fires on its trusted key press; unregistering the last one and the owner's cleanup release the listeners",
    async exercise(invoke, h) {
      const fired = this.fired = [];
      const normalize = keys => [].concat(keys).map(k => k.toUpperCase());
      const choose = (state, e, entries) => entries.find(x => x.keys.every(k => state.held.map(s => s.toUpperCase()).includes(k)));
      const api = h.root(() => invoke(undefined, empty, normalize, held, choose));
      const off = api.register({ keys: "m", handler: e => { fired.push(e.key); } });
      await press(h, "m");
      h.assert(fired.join() === "m", "fired " + fired.join());
      off();
      await press(h, "m");
      h.assert(fired.length === 1, "fired after unregistering");
      api.register({ keys: "n", handler: e => { fired.push(e.key); } });
      await press(h, "n");
      h.assert(fired.join() === "m,n", "fired " + fired.join());
    },
    late: [["press", "n"]],
    after() { if (this.fired.length !== 2) throw new Error("a shortcut fired after the owner's cleanup"); },
  },
  bindMany: {
    what: "each definition fires on its trusted key press, and the returned stopper releases every listener",
    async exercise(invoke, h) {
      const fired = this.fired = [];
      const normalize = keys => [].concat(keys).map(k => k.toUpperCase());
      const choose = (state, e, entries) => entries.find(x => x.keys.every(k => state.held.map(s => s.toUpperCase()).includes(k)));
      const stop = invoke([{ keys: "j", handler: () => { fired.push("j"); } }, { keys: "l", handler: () => { fired.push("l"); } }], undefined, empty, normalize, held, choose);
      await press(h, "j"); await press(h, "l");
      h.assert(fired.join() === "j,l", "fired " + fired.join());
      stop();
      await press(h, "j");
      h.assert(fired.length === 2, "fired after the stopper");
    },
  },
};
