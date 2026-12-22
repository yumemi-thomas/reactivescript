import { action, affects, createOptimistic, createSignal, onCleanup } from "solid-js";
import { isServer } from "@solidjs/web";

export function connect({
  INTERNAL_OPTIONS,
  isDev,
  noop,
  access,
  createPermission,
  denied,
  supported,
}) {
  const isNotificationSupported = () => supported(isServer, !isServer && "Notification" in window);
  function makeNotification(title, options) {
    if (!isNotificationSupported()) return [() => null, noop];
    let current;
    let closeHandler;
    const close = () => {
      if (current && closeHandler) {
        current.removeEventListener("close", closeHandler);
        closeHandler = undefined;
      }
      current?.close();
      current = undefined;
    };
    const show = () => {
      if (denied(Notification.permission)) {
        if (isDev)
          console.warn(
            `[@solid-primitives/notification] show() called with Notification.permission "${Notification.permission}" \u2014 must be "granted".`,
          );
        return null;
      }
      close();
      const n = new Notification(title, options);
      current = n;
      closeHandler = () => {
        if (current === n) {
          current = undefined;
          closeHandler = undefined;
        }
      };
      n.addEventListener("close", closeHandler);
      return n;
    };
    return [show, close];
  }
  function createNotification(title, options, handlers) {
    const supported = isNotificationSupported();
    if (!supported) {
      return { show: () => null, close: noop, notification: () => null, supported };
    }
    const [notification, setNotification] = createSignal(null, INTERNAL_OPTIONS);
    let current = null;
    let currentCleanup;
    const close = () => {
      const notification2 = current;
      currentCleanup?.();
      currentCleanup = undefined;
      notification2?.close();
      current = null;
      setNotification(null);
      if (notification2) handlers?.onClose?.(notification2);
    };
    const show = () => {
      if (denied(Notification.permission)) {
        if (isDev)
          console.warn(
            `[@solid-primitives/notification] show() called with Notification.permission "${Notification.permission}" \u2014 must be "granted".`,
          );
        return null;
      }
      close();
      const n = new Notification(access(title), access(options));
      current = n;
      const onCloseEvent = () => {
        if (current === n) {
          currentCleanup?.();
          currentCleanup = undefined;
          current = null;
          setNotification(null);
          handlers?.onClose?.(n);
        }
      };
      n.addEventListener("close", onCloseEvent);
      const cleanups = [() => n.removeEventListener("close", onCloseEvent)];
      if (handlers?.onClick) {
        const h = () => handlers.onClick(n);
        n.addEventListener("click", h);
        cleanups.push(() => n.removeEventListener("click", h));
      }
      if (handlers?.onError) {
        const h = () => handlers.onError(n);
        n.addEventListener("error", h);
        cleanups.push(() => n.removeEventListener("error", h));
      }
      currentCleanup = () => cleanups.forEach((fn) => fn());
      setNotification(n);
      return n;
    };
    onCleanup(close);
    return { show, close, notification, supported };
  }
  function createNotificationPermission() {
    if (!isNotificationSupported()) {
      return {
        permission: () => "unknown",
        requestPermission: () => Promise.resolve(),
        pending: () => false,
      };
    }
    const permission = createPermission("notifications");
    const [pending, setPending] = createOptimistic(false, INTERNAL_OPTIONS);
    const requestPermission = action(function* () {
      setPending(true);
      affects(permission);
      try {
        yield Notification.requestPermission();
      } finally {
        setPending(false);
      }
    });
    return { permission, requestPermission, pending };
  }
  return {
    createNotification,
    createNotificationPermission,
    isNotificationSupported,
    makeNotification,
  };
}

export {
  instantiate as startMakeNotification,
  instantiate as startCreateNotification,
  instantiate as startCreateNotificationPermission,
} from "./instantiate.js";
