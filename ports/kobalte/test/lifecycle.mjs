// Run in the browser before loading the bundle. Count active listeners and
// observation targets across all owners, including nested context providers.
export function trackResources() {
  const counts = {};
  function watchListeners(proto, name) {
    const add = proto.addEventListener;
    const remove = proto.removeEventListener;
    const active = new Map();
    proto.addEventListener = function (type, callback, options) {
      if (type === name) {
        if (!active.has(this)) active.set(this, new Set());
        active.get(this).add(callback);
      }
      return add.call(this, type, callback, options);
    };
    proto.removeEventListener = function (type, callback, options) {
      if (type === name) active.get(this)?.delete(callback);
      return remove.call(this, type, callback, options);
    };
    counts[name] = () => [...active.values()].reduce((sum, listeners) => sum + listeners.size, 0);
  }
  function watchObserver(name) {
    const active = new Map();
    window[name] = class extends window[name] {
      observe(el, ...args) {
        super.observe(el, ...args);
        // Playwright installs its own document observer. Kobalte only
        // observes elements, including the currently mounted tab panels.
        if (!(el instanceof Element)) return;
        if (!active.has(this)) active.set(this, new Set());
        active.get(this).add(el);
      }
      unobserve(el) {
        super.unobserve(el);
        active.get(this)?.delete(el);
      }
      disconnect() {
        super.disconnect();
        active.delete(this);
      }
    };
    counts[name] = () => [...active.values()].reduce((sum, targets) => sum + targets.size, 0);
  }
  watchListeners(window, "languagechange");
  watchListeners(HTMLFormElement.prototype, "reset");
  watchObserver("ResizeObserver");
  watchObserver("MutationObserver");
  window.resourceCounts = () => Object.fromEntries(Object.entries(counts).map(([name, count]) => [name, count()]));
}
