import { action, createOptimistic, createSignal, getOwner, onCleanup } from "solid-js";
import { isServer } from "@solidjs/web";

const internal = { ownedWrite: true };
export const encode = encodeURIComponent;
export const sender = denial => async data => {
  const available = !!navigator.share;
  const reason = denial(data, available, !data.files || (available && !!navigator.canShare?.(data)));
  if (reason) throw reason;
  await navigator.share(data);
};
export function web(send) {
  const [pending, setPending] = createOptimistic(false, internal);
  const [status, setStatus] = createSignal(undefined, internal);
  const [message, setMessage] = createSignal(undefined, internal);
  const share = isServer ? async () => {} : action(function* (data) {
    setPending(true);
    setStatus(undefined);
    setMessage(undefined);
    try {
      yield send(data);
      setStatus(true);
    } catch (reason) {
      setStatus(false);
      setMessage(String(reason));
    } finally {
      setPending(false);
    }
  });
  return { pending, status, message, share };
}
export function popup(read, host, rules) {
  const [isSharing, set] = createSignal(false, internal);
  if (isServer) return { share() {}, close() {}, isSharing };
  host ??= window;
  const { width = 436, height = 636 } = read().popup ?? {};
  let timer;
  const close = () => {
    clearInterval(timer);
    timer = undefined;
    host.close();
    set(false);
  };
  if (getOwner()) onCleanup(() => clearInterval(timer));
  const share = selected => {
    const data = read();
    const network = selected || data.network || "";
    const w = host.innerWidth || document.documentElement.clientWidth || host.screenX;
    const h = host.innerHeight || document.documentElement.clientHeight || host.screenY;
    const features = rules.placement(w, h, w / host.screen.availWidth, host.screenLeft, host.screenTop, width, height);
    if (timer != null) close();
    const child = host.open(rules.link(network, data), "sharer-" + network, features);
    if (!child) return;
    child.focus();
    set(true);
    timer = setInterval(() => {
      if (child.closed) {
        clearInterval(timer);
        timer = undefined;
        set(false);
      }
    }, 500);
  };
  return { share, close, isSharing };
}
