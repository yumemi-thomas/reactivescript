// Narrow declaration shapes only. The caller also matches the compiler's
// complete obligation set before exposing a recipe.
const assert = require("node:assert/strict");

function plan(fn) {
  const { params, ret, cbs } = fn;
  if (cbs.some(c => c.ref || c.field)) return;
  const types = params.map(p => p.slice(p.indexOf(":") + 1).trim());
  const handlers = cbs.filter(c => c.handler && /=> void$/.test(types[c.index]));
  const first = cbs[0];
  if (first.index === 0 && first.tracked && fn.inst) {
    if (ret === "ref T" && cbs.length === 1 && /^tracked \((?:\w+: T \| undefined)?\) => T$/.test(types[0])
      && (params.length === 1 || (params.length === 2 && types[1].endsWith(" | undefined"))))
      return { kind: "accessor", recipe: { accessor: true } };
    // An effect apply may return a cleanup. Exercise both replacement
    // and owner disposal with an actual returned callback.
    const returnsCleanup = cbs.length === 2 && cbs[1].handler && /=> void \| VoidFunction$/.test(types[cbs[1].index]);
    if (returnsCleanup) handlers.push(cbs[1]);
    if (ret === "void" && /^tracked \(\) => (boolean|string)$/.test(types[0])
      && handlers.length === cbs.length - 1 && handlers.length >= 1 && handlers.length <= 2
      && types.every((type, i) => !i || type === "boolean" || handlers.some(c => c.index === i))) {
      const change = handlers[0].name, cleanup = handlers[1]?.name ?? null;
      return { kind: "effect", returnsCleanup, recipe: { change, cleanup, initial: false },
        boolean: types[0].endsWith("boolean"), params: types.map((_, i) => handlers.find(c => c.index === i)?.name) };
    }
  }
  if (handlers.length !== 1 || cbs.length !== 1) return;
  if (first.index === 0 && params.slice(1).every(p => /^\w+\?:/.test(p))) {
    if (ret === "IntersectionObserver" || ret === "ResizeObserver")
      return { kind: "observer", recipe: { observer: ret, owner: false } };
    if (/^\{ observe: \(\w+: \w+\) => void; unobserve: \(\w+: \w+\) => void \}$/.test(ret)
      && /ResizeObserverEntry\[\]/.test(types[0]))
      return { kind: "observer", recipe: { observer: "ResizeObserver", owner: true }, ownerOnly: true };
  }
  if (first.index === 1 && params.length === 2 && /^(VoidFunction|\(\) => void)$/.test(ret)
    && /^\w+: (?:[A-Z]\w*|import\(".+"\)\.\w+(?:<\w+>)?)$/.test(params[0])
    && !["Element", "EventTarget", "Document", "HTMLElement"].includes(types[0]))
    return { kind: "subscription", recipe: { subscription: "repeat", initial: false } };
}

function validate(plan, recipe) {
  assert.deepEqual(Object.keys(recipe).sort(), Object.keys(plan.recipe).sort());
  for (const [k, v] of Object.entries(plan.recipe)) {
    if (k === "initial" || (k === "owner" && !plan.ownerOnly)) assert.equal(typeof recipe[k], "boolean");
    else if (k === "subscription") assert(["once", "repeat"].includes(recipe[k]), "invalid subscription");
    else assert.equal(recipe[k], v, "invalid " + k);
  }
}

function computation(s, fn, plan, recipe, early) {
  const accessor = plan.kind === "accessor";
  const values = plan.boolean ? [false, true, false, true] : ["first", "second", "third", "last"];
  const [get, set] = s.createSignal(values[0]);
  const calls = [], expected = [];
  let reads = 0, tracked = 0, dispose, consumer;
  function read() {
    reads++;
    if (s.getObserver() && s.getObserver() !== consumer) tracked++;
    return get();
  }
  function deliver(value) {
    assert(!s.getObserver(), "handler called inside tracking");
    calls.push(value);
    if (plan.returnsCleanup) return () => calls.push("released");
  }
  try {
    s.createRoot(stop => {
      dispose = stop;
      if (accessor) {
        const result = fn(read);
        assert.equal(typeof result, "function", "expected accessor");
        // A bare return of the supplied reader would inherit our own tracking.
        s.createEffect(() => {
          consumer = s.getObserver();
          return result();
        }, deliver);
      } else {
        fn(read, ...plan.params.slice(1).map(name => !name ? false :
          name === recipe.change ? deliver : () => deliver("cleanup")));
      }
    });
    s.flush();
    assert(tracked > 0, "missing tracked read");
    if (accessor || recipe.initial) expected.push(values[0]);
    assert.deepEqual(calls, expected, "initial delivery");
    if (!early) for (const value of values.slice(1, 3)) {
      const before = tracked;
      set(value);
      s.flush();
      assert(tracked > before, "missing tracked update");
      if (plan.returnsCleanup && expected.length) expected.push("released");
      expected.push(value);
      assert.deepEqual(calls, expected, "reactive delivery");
    }
    dispose();
    dispose = undefined;
    s.flush();
    if (recipe.cleanup) expected.push("cleanup");
    if (plan.returnsCleanup && expected.length) expected.push("released");
    assert.deepEqual(calls, expected, "owner cleanup");
    const before = reads;
    set(values[3]);
    s.flush();
    assert.equal(reads, before, "read survived disposal");
    assert.deepEqual(calls, expected, "delivery after disposal");
  } finally { dispose?.(); }
}

// A reviewed factory supplies a fresh real store or a controlled publisher.
// The runner owns registration, notification counts and unsubscribe ordering.
function subscription(s, fn, recipe, factory, early) {
  const source = factory();
  let dispose;
  const calls = [], expected = [];
  try {
    const release = s.createRoot(stop => {
      dispose = stop;
      return fn(source.input, value => {
        assert(!s.getObserver(), "handler called inside tracking");
        calls.push(value);
      });
    });
    assert.equal(typeof release, "function", "missing unsubscribe");
    if (recipe.initial) expected.push(source.current());
    assert.deepEqual(calls, expected, "initial subscription");
    if (!early) for (let i = 0; i < 2; i++) {
      const value = source.emit();
      if (!i || recipe.subscription === "repeat") expected.push(value);
      assert.deepEqual(calls, expected, "subscription delivery");
    }
    release();
    source.released?.(early);
    source.emit();
    assert.deepEqual(calls, expected, "subscription survived release");
    dispose();
    dispose = undefined;
    source.emit();
    assert.deepEqual(calls, expected, "subscription survived disposal");
  } finally {
    try { dispose?.(); } finally { source.destroy?.(); }
  }
}

function observer(s, fn, recipe, early, owner) {
  const key = recipe.observer, saved = Object.getOwnPropertyDescriptor(globalThis, key);
  const instances = [], calls = [];
  let dispose;
  class Observer {
    targets = new Set();
    constructor(callback) { this.callback = callback; instances.push(this); }
    observe(node) { this.targets.add(node); }
    unobserve(node) { this.targets.delete(node); }
    disconnect() { this.targets.clear(); }
    send() {
      if (this.targets.size) this.callback([...this.targets].map(target => ({ target })), this);
    }
  }
  Object.defineProperty(globalThis, key, { configurable: true, value: Observer });
  try {
    const api = s.createRoot(stop => {
      dispose = stop;
      return fn((entries, instance) => {
        assert(!s.getObserver(), "handler called inside tracking");
        assert.equal(instance, instances[0]);
        calls.push(entries.map(e => e.target));
      });
    });
    assert.equal(instances.length, 1, "expected one observer");
    const [driver] = instances;
    const a = { id: 1 }, b = { id: 2 };
    api.observe(a);
    api.observe(b);
    assert.deepEqual(driver.targets, new Set([a, b]));
    assert.deepEqual(calls, []);
    if (!early) {
      driver.send();
      api.unobserve(a);
      driver.send();
      assert.deepEqual(calls, [[a, b], [b]], "observer delivery");
    }
    if (owner) { dispose(); dispose = undefined; }
    else api.disconnect();
    assert.equal(driver.targets.size, 0, "observer survived cleanup");
    driver.send();
    assert.equal(calls.length, early ? 0 : 2, "observer called after cleanup");
  } finally {
    try { dispose?.(); } finally {
      if (saved) Object.defineProperty(globalThis, key, saved);
      else delete globalThis[key];
    }
  }
}

function exercise(s, fn, plan, recipe, factory) {
  for (const early of [true, false]) {
    if (plan.kind === "subscription") subscription(s, fn, recipe, factory, early);
    else if (plan.kind === "observer") {
      if (!plan.ownerOnly) observer(s, fn, recipe, early, false);
      if (recipe.owner) observer(s, fn, recipe, early, true);
    } else computation(s, fn, plan, recipe, early);
  }
}

module.exports = { plan, validate, exercise };
