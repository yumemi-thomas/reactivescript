import { getRequestEvent, isServer } from "@solidjs/web";
import { createStore, untrack } from "solid-js";

export function historyScope(makeEventListener, tryOnCleanup, fields) {
  let locationFallback;
  const historyStateListeners = new Set();
  const patchedHistories = new WeakSet();
  function patchHistoryState() {
    if (patchedHistories.has(history)) return;
    patchedHistories.add(history);
    const pushState = history.pushState.bind(history);
    const replaceState = history.replaceState.bind(history);
    const notify = () => historyStateListeners.forEach((listener) => listener());
    history.pushState = (...args) => {
      pushState(...args);
      notify();
    };
    history.replaceState = (...args) => {
      replaceState(...args);
      notify();
    };
  }
  function getLocationStateFromFallback(value) {
    return typeof value === "string" || value instanceof URL ? fields(new URL(value)) : value;
  }
  function updateLocation(href, method) {
    if (isServer) return;
    if (method === "push") return history.pushState(null, "", href);
    if (method === "replace") return history.replaceState(null, "", href);
    location.href = href;
  }
  function setLocationFallback(fallback) {
    if (isServer) locationFallback = getLocationStateFromFallback(fallback);
  }
  function initial(fallback) {
    if (!isServer) return fields(location);
    const value = fallback || getRequestEvent()?.request.url || locationFallback;
    if (!value) {
      throw new Error(
        "createLocationState requires a location fallback for server execution. Pass one as an argument, set a global one with setLocationFallback, or run inside a request context that provides one via getRequestEvent.",
      );
    }
    return getLocationStateFromFallback(value);
  }
  function listen(updateState) {
    if (isServer) return;
    makeEventListener(window, "popstate", updateState)();
    makeEventListener(window, "hashchange", updateState)();
    patchHistoryState();
    historyStateListeners.add(updateState);
    tryOnCleanup(() => historyStateListeners.delete(updateState))();
  }
  return { initial, listen, setLocationFallback, updateLocation };
}

export function shared(root, make, ...args) { return root(() => make(...args)())(); }
// the pair is read once, untracked: an .rx factory answers it as an accessor whose value never changes
export function locationFor(useShared, shared, make) { return untrack(() => useShared ? shared() : make()()); }
export function paramStore(read) { return createStore(read, {})[0]; }
export const params = search => new URLSearchParams(search);
export function pairs(search, append) {
  const result = new Map();
  for (const [key, value] of typeof search === "string" ? params(search) : search)
    result.set(key, append(result.get(key), value));
  return Object.fromEntries(result);
}
export const urlInstance = (url, base) => new URL(url, base);
export const currentURL = () => new URL(location.href);
export function assign(url, key, value) { url[key] = value; }
export const untracked = set => (...args) => untrack(() => set(...args));

export function classes(makeTrigger, makeRecord) {
  // An .rx factory answers its result as an accessor; the pair it holds never changes, so it is read once, untracked
  // (a direct read in a component body is STRICT_READ_UNTRACKED in development).
  const createTriggerCache = () => untrack(() => makeTrigger()());
  const createURLRecord = (...args) => untrack(() => makeRecord(...args)());
  function createSearchParams(init = "") {
    return new ReactiveSearchParams(init);
  }
  const WHOLE = Symbol("whole");
  const ReactiveSearchParams = class _ReactiveSearchParams extends URLSearchParams {
    #track;
    #dirty;
    #onChange;
    /**
     * @param init same as the `URLSearchParams` constructor's argument.
     * @param onChange @internal called after every mutation — used by {@link ReactiveURL} to sync `url.search` from its `.searchParams`.
     */
    constructor(init, onChange) {
      super(init instanceof _ReactiveSearchParams ? untrack(() => init.toString()) : init);
      const [track, dirty] = createTriggerCache();
      this.#track = track;
      this.#dirty = dirty;
      this.#onChange = onChange;
    }
    #notify(name) {
      if (name !== undefined) this.#dirty(name);
      this.#dirty(WHOLE);
      this.#onChange?.();
    }
    // writes
    append(name, value) {
      super.append(name, value);
      this.#notify(name);
    }
    delete(name) {
      if (!super.has(name)) return;
      super.delete(name);
      this.#notify(name);
    }
    set(name, value) {
      const prev = super.getAll(name);
      if (prev.length === 1 && prev[0] === value) return;
      super.set(name, value);
      this.#notify(name);
    }
    sort() {
      super.sort();
      this.#notify();
    }
    // reads
    get(name) {
      this.#track(name);
      return super.get(name);
    }
    getAll(name) {
      this.#track(name);
      return super.getAll(name);
    }
    has(name) {
      this.#track(name);
      return super.has(name);
    }
    toString() {
      this.#track(WHOLE);
      return super.toString();
    }
    keys() {
      this.#track(WHOLE);
      return super.keys();
    }
    entries() {
      this.#track(WHOLE);
      return super.entries();
    }
    values() {
      this.#track(WHOLE);
      return super.values();
    }
    forEach(callbackfn) {
      this.#track(WHOLE);
      super.forEach(callbackfn);
    }
    [Symbol.iterator]() {
      return this.entries();
    }
  };

  function createURL(url, base) {
    return new ReactiveURL(url, base);
  }
  const ReactiveURL = class {
    #fields;
    #set;
    #searchParamsInstance;
    // Guards the two-way sync between `.search` and `.searchParams` against re-entrant
    // ping-pong: a write on one side notifies the other, which would otherwise write back.
    #syncingSearchParams = false;
    constructor(url, base) {
      const [fields, setURL] = createURLRecord(url, base);
      this.#fields = fields;
      this.#set = (a, b) =>
        untrack(() => {
          const result = setURL(a, b);
          this.#syncSearchParamsFromSearch(result.search);
          return result;
        });
    }
    /** Applies the current `.search` string onto `.searchParams`, diffing so unrelated keys are left untouched. */
    #syncSearchParamsFromSearch(search) {
      const rsp = this.#searchParamsInstance;
      if (!rsp || this.#syncingSearchParams) return;
      this.#syncingSearchParams = true;
      try {
        untrack(() => {
          const stale = new Set(rsp.keys());
          new URLSearchParams(search).forEach((value, name) => {
            if (stale.delete(name)) rsp.set(name, value);
            else rsp.append(name, value);
          });
          stale.forEach((name) => rsp.delete(name));
        });
      } finally {
        this.#syncingSearchParams = false;
      }
    }
    get hash() {
      return this.#fields.hash;
    }
    set hash(hash) {
      this.#set("hash", hash);
    }
    get host() {
      return this.#fields.host;
    }
    set host(host) {
      this.#set("host", host);
    }
    get hostname() {
      return this.#fields.hostname;
    }
    set hostname(hostname) {
      this.#set("hostname", hostname);
    }
    get href() {
      return this.#fields.href;
    }
    set href(href) {
      this.#set("href", href);
    }
    get origin() {
      return this.#fields.origin;
    }
    get password() {
      return this.#fields.password;
    }
    set password(password) {
      this.#set("password", password);
    }
    get pathname() {
      return this.#fields.pathname;
    }
    set pathname(pathname) {
      this.#set("pathname", pathname);
    }
    get port() {
      return this.#fields.port;
    }
    set port(port) {
      this.#set("port", port);
    }
    get protocol() {
      return this.#fields.protocol;
    }
    set protocol(protocol) {
      this.#set("protocol", protocol);
    }
    get search() {
      return this.#fields.search;
    }
    set search(search) {
      this.#set("search", search);
    }
    get username() {
      return this.#fields.username;
    }
    set username(username) {
      this.#set("username", username);
    }
    toString() {
      return this.href;
    }
    toJSON() {
      return this.href;
    }
    /**
     * Same as in the `URL` class, returns an instance of {@link ReactiveSearchParams}, connected to this `ReactiveURL` instance.
     *
     * The reference is stable — the `searchParams` field can be destructured without losing reactivity.
     * ```ts
     * const url = new ReactiveURL("http://example.com");
     * const { searchParams } = url;
     * createEffect(
     *   () => searchParams.get("foo"),
     *   foo => console.log(foo),
     * );
     * url.search = "?foo=bar"; // will cause the effect to rerun
     * ```
     */
    get searchParams() {
      let rsp = this.#searchParamsInstance;
      if (!rsp) {
        rsp = this.#searchParamsInstance = new ReactiveSearchParams(
          untrack(() => this.search),
          () => {
            if (this.#syncingSearchParams) return;
            this.#syncingSearchParams = true;
            try {
              untrack(() => {
                this.search = rsp.toString();
              });
            } finally {
              this.#syncingSearchParams = false;
            }
          },
        );
      }
      return rsp;
    }
  };
  return { ReactiveSearchParams, ReactiveURL, createSearchParams, createURL };
}

export { instantiate as startCreateSearchParams, instantiate as startCreateURL } from "./instantiate.js";
