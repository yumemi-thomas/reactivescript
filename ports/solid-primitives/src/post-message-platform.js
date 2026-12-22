import { createEffect, createSignal } from "solid-js";
import { isServer } from "@solidjs/web";

export function connect({ access, INTERNAL_OPTIONS, noop, rejectOrigin, receiverFor }) {
  // post-message
  const ENVELOPE_KEY = "__solidPrimitivesPostMessage";
  const isEnvelope = (v) => typeof v === "object" && v !== null && typeof v[ENVELOPE_KEY] === "string";
  const isWindow = (t) => {
    try {
      return t.window === t;
    } catch {
      return false;
    }
  };
  const isIframe = (t) => {
    if (isWindow(t)) return false;
    try {
      return "contentWindow" in t;
    } catch {
      return false;
    }
  };
  const isPort = (t) => {
    if (isWindow(t) || isIframe(t)) return false;
    try {
      return typeof t.start === "function";
    } catch {
      return false;
    }
  };
  function makePostMessage(target, options = {}) {
    const iframe = isIframe(target);
    const port = !iframe && isPort(target);
    const { allowedOrigins, targetOrigin, channel, validate } = options;
    if (!port && !Array.isArray(allowedOrigins)) {
      throw new TypeError(
        "makePostMessage: `allowedOrigins` is required when the target is a Window or iframe.",
      );
    }
    const listeners = new Set();
    let closed = false;
    const resolveWindow = () => (iframe ? target.contentWindow : target);
    const handler = (event) => {
      if (closed) return;
      const e = event;
      if (!port) {
        const w = resolveWindow();
        if (!w || e.source !== w) return;
        if (rejectOrigin(allowedOrigins, e.origin)) return;
      }
      let data = e.data;
      if (channel !== undefined) {
        if (!isEnvelope(data) || data[ENVELOPE_KEY] !== channel) return;
        data = data.data;
      }
      if (validate && !validate(data)) return;
      for (const listener of [...listeners]) {
        try {
          listener(data, e);
        } catch (error) {
          queueMicrotask(() => {
            throw error;
          });
        }
      }
    };
    const receiver = receiverFor(port, target, options, port ? undefined : window);
    receiver.addEventListener("message", handler);
    if (port) target.start();
    return {
      send(data, transfer) {
        if (closed) return false;
        const payload = channel !== undefined ? { [ENVELOPE_KEY]: channel, data } : data;
        if (port) {
          target.postMessage(payload, transfer ?? []);
          return true;
        }
        if (typeof targetOrigin !== "string") {
          throw new TypeError(
            "makePostMessage: `targetOrigin` is required to send to a Window or iframe.",
          );
        }
        const w = resolveWindow();
        if (!w) return false;
        w.postMessage(payload, { targetOrigin, transfer: transfer ?? [] });
        return true;
      },
      onMessage(listener) {
        if (!closed) listeners.add(listener);
        return () => listeners.delete(listener);
      },
      close() {
        if (closed) return;
        closed = true;
        listeners.clear();
        receiver.removeEventListener("message", handler);
      },
    };
  }
  function createPostMessage(options) {
    if (isServer) {
      return {
        send: () => false,
        onMessage: () => noop,
        close: noop,
        message: () => undefined,
      };
    }
    const [message, setMessage] = createSignal(undefined, {
      ...INTERNAL_OPTIONS,
      equals: false,
    });
    const listeners = new Set();
    let current;
    let closed = false;
    createEffect(
      // Boxed: the runtime probes a compute result for `.then` (promise detection),
      // which throws a SecurityError on a cross-origin WindowProxy.
      () => ({ t: access(options.target) }),
      ({ t }) => {
        if (!t || closed) return;
        const handle = makePostMessage(t, options);
        const off = handle.onMessage((data, event) => {
          setMessage(() => data);
          for (const l of [...listeners]) l(data, event);
        });
        current = handle;
        return () => {
          off();
          handle.close();
          if (current === handle) current = undefined;
        };
      },
    );
    return {
      message,
      send: (data, transfer) => (current ? current.send(data, transfer) : false),
      onMessage(listener) {
        if (!closed) listeners.add(listener);
        return () => listeners.delete(listener);
      },
      close() {
        closed = true;
        listeners.clear();
        current?.close();
        current = undefined;
      },
    };
  }
  return {
    createPostMessage,
    makePostMessage,
  };
}
