import { createSignal, onCleanup, onSettled } from "solid-js";
import { sharedConfig } from "solid-js/internal";
import { isServer } from "@solidjs/web";
import { share } from "./singleton-owner.js";

let fallback = 16;
export const serverSize = n => { if (isServer) fallback = n; };
export const measure = () => isServer ? fallback : parseFloat(window.getComputedStyle(document.documentElement).fontSize);
// While the page hydrates, the size starts from the server's answer, so the text the server sent is the text the browser
// computes (10 SV-7c), and the root font is measured once the page settles. onSettled takes a hydration id on both
// sides, so the server takes it too (its callback never runs there), and the callback's body is a block: a returned
// value is a cleanup to Solid. A fresh mount measures at once.
function observe(styles) {
  const read = measure;
  const [size, setSize] = createSignal(sharedConfig.hydrating ? fallback : read());
  if (sharedConfig.hydrating) onSettled(() => { setSize(read()); });
  const node = document.createElement("div");
  Object.assign(node.style, styles);
  document.body.appendChild(node);
  let first = true;
  const observer = new ResizeObserver(() => {
    if (first) first = false;
    else setSize(read());
  });
  observer.observe(node);
  onCleanup(() => { node.remove(); observer.disconnect(); });
  return size;
}
const shared = share(observe, 16);
export function rem(reuse, styles) {
  if (isServer) {
    onSettled(() => {});
    return measure;
  }
  return reuse && !sharedConfig.hydrating ? shared(styles) : observe(styles);
}
