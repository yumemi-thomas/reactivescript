import { createSignal, getObserver, getOwner, $PROXY, $TRACK, DEV } from "solid-js";
import { isServer } from "@solidjs/web";

export function connect({ canWrap, unchanged }) {
  function isWrappable(obj) {
    if (obj == null || typeof obj !== "object" || Object.isFrozen(obj)) return false;
    const proto = Object.getPrototypeOf(obj);
    return canWrap(proto, Object.prototype, Array.isArray(obj));
  }
  let $NODE = Symbol("mutable-node");
  let $HAS = Symbol("mutable-has");
  let $SELF = Symbol("mutable-self");
  function getNodes(target, symbol) {
    let nodes = target[symbol];
    if (!nodes) Object.defineProperty(target, symbol, { value: (nodes = Object.create(null)) });
    return nodes;
  }
  function getNode(nodes, property, value) {
    if (nodes[property]) return nodes[property];
    const [s, set] = createSignal(value, {
      equals: false,
      ownedWrite: true,
    });
    s.$ = set;
    return (nodes[property] = s);
  }
  function trackSelf(target) {
    getObserver() && getNode(getNodes(target, $NODE), $SELF)();
  }
  function ownKeys(target) {
    trackSelf(target);
    return Reflect.ownKeys(target);
  }
  function setProperty(state, property, value, deleting = false) {
    if (unchanged(deleting, state[property], value)) return;
    const prev = state[property],
      len = state.length;
    if (DEV) DEV.hooks.onStoreNodeUpdate && DEV.hooks.onStoreNodeUpdate(state, property, value, prev);
    if (value === undefined) {
      delete state[property];
      if (state[$HAS] && state[$HAS][property] && prev !== undefined) state[$HAS][property].$();
    } else {
      state[property] = value;
      if (state[$HAS] && state[$HAS][property] && prev === undefined) state[$HAS][property].$();
    }
    let nodes = getNodes(state, $NODE),
      node;
    if ((node = getNode(nodes, property, prev))) node.$(() => value);
    if (Array.isArray(state) && state.length !== len) {
      for (let i = state.length; i < len; i++) (node = nodes[i]) && node.$();
      (node = getNode(nodes, "length", len)) && node.$(state.length);
    }
    (node = nodes[$SELF]) && node.$();
  }
  function proxyDescriptor(target, property) {
    const desc = Reflect.getOwnPropertyDescriptor(target, property);
    if (
      desc &&
      !desc.get &&
      !desc.set &&
      desc.configurable &&
      property !== $PROXY &&
      property !== $NODE
    ) {
      delete desc.value;
      delete desc.writable;
      desc.get = () => target[$PROXY][property];
      desc.set = (v) => (target[$PROXY][property] = v);
    }
    return desc;
  }
  const proxyTraps = {
    get(target, property, receiver) {
      if (property === $PROXY) return receiver;
      if (property === $TRACK) {
        trackSelf(target);
        return receiver;
      }
      const nodes = getNodes(target, $NODE),
        tracked = nodes[property];
      if (property === $NODE || property === $HAS || property === "__proto__")
        return tracked ? tracked() : target[property];
      const desc = Object.getOwnPropertyDescriptor(target, property),
        isFn = typeof target[property] === "function";
      let value;
      if (getObserver()) {
        if (tracked) {
          value = tracked();
        } else if ((!isFn || target.hasOwnProperty(property)) && !(desc && desc.get)) {
          value = getNode(nodes, property, target[property])();
        } else {
          value = target[property];
        }
      } else {
        value = target[property];
        if (value != null && isFn && value === Array.prototype[property])
          return (...args) => Array.prototype[property].apply(receiver, args);
      }
      return isWrappable(value) ? wrap(value) : value;
    },
    has(target, property) {
      if (
        property === $PROXY ||
        property === $TRACK ||
        property === $NODE ||
        property === $HAS ||
        property === "__proto__"
      )
        return true;
      getObserver() && getNode(getNodes(target, $HAS), property)();
      return property in target;
    },
    set(target, property, value) {
      setProperty(target, property, value);
      return true;
    },
    deleteProperty(target, property) {
      setProperty(target, property, undefined, true);
      return true;
    },
    ownKeys,
    getOwnPropertyDescriptor: proxyDescriptor,
    /*
    TODO: add defineProperty trap
    https://github.com/solidjs/solid/issues/1392
    */
  };
  function wrap(value) {
    let proxy = value[$PROXY];
    if (!proxy) {
      Object.defineProperty(value, $PROXY, { value: (proxy = new Proxy(value, proxyTraps)) });
      const desc = Object.getOwnPropertyDescriptors(value);
      for (const prop of Object.keys(value)) {
        if (desc[prop].get) Object.defineProperty(value, prop, { get: desc[prop].get.bind(proxy) });
        if (desc[prop].set) {
          const og = desc[prop].set;
          Object.defineProperty(value, prop, { set: (v) => og.call(proxy, v) });
        }
      }
    }
    return proxy;
  }
  function createMutable(state, _options) {
    if (isServer) return state;
    const unwrappedStore = state;
    if (DEV && (state === null || (typeof state !== "object" && typeof state !== "function")))
      throw new Error(
        `Unexpected value ${String(state)} received when initializing 'createMutable'. Expected a non-null object or function.`,
      );
    const wrappedStore = wrap(unwrappedStore);
    if (DEV) DEV.hooks.onGraph?.(unwrappedStore, getOwner());
    return wrappedStore;
  }
  function modifyMutable(state, modifier) {
    modifier(state);
  }
  return {
    createMutable,
    modifyMutable,
  };
}
