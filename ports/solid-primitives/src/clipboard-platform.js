import { createEffect, createMemo, createSignal, onCleanup } from "solid-js";
import { isServer } from "@solidjs/web";

export function connect({ access, INTERNAL_OPTIONS, textField, plainText }) {
  const writeClipboard = async (data) => {
    if (isServer) return;
    typeof data === "string"
      ? await navigator.clipboard.writeText(data)
      : await navigator.clipboard.write(data);
  };
  function readClipboard() {
    if (isServer) return Promise.resolve([]);
    return navigator.clipboard.read();
  }
  const makeClipboard = () => {
    return [writeClipboard, readClipboard, newClipboardItem];
  };
  async function readClipboardItems() {
    try {
      const items = await readClipboard();
      if (!items.length) return [];
      return Promise.all(
        items.map(async (item) => {
          const type = item.types[item.types.length - 1];
          const blob = await item.getType(type);
          const text = plainText(blob.type) ? await blob.text() : undefined;
          return { type, blob, text };
        }),
      );
    } catch {
      return [];
    }
  }
  const createClipboard = (data, deferInitial) => {
    if (isServer) {
      return [() => [], () => undefined, async () => undefined];
    }
    const [trigger, setTrigger] = createSignal(undefined, { equals: false });
    const clipboard = createMemo((prev) => {
      trigger();
      if (prev === undefined) return [];
      return readClipboardItems();
    });
    const refetch = () => setTrigger();
    navigator.clipboard.addEventListener("clipboardchange", refetch);
    onCleanup(() => navigator.clipboard.removeEventListener("clipboardchange", refetch));
    if (data) {
      let skip = deferInitial !== false;
      createEffect(
        () => data(),
        (value) => {
          if (skip) {
            skip = false;
            return;
          }
          writeClipboard(value);
        },
      );
    }
    return [clipboard, refetch, writeClipboard];
  };
  const copyToClipboard = (options) => {
    let _el;
    const setValue = () => {
      if (!_el) return;
      const opts = access(options ?? {});
      let data = opts.value;
      if (!data) {
        data = _el[textField(_el.tagName.toLowerCase())];
      }
      const write = opts.setter ?? ((d) => navigator.clipboard.writeText(d));
      if (opts.highlight) opts.highlight(_el);
      write(data);
    };
    onCleanup(() => _el?.removeEventListener("click", setValue));
    return (el) => {
      _el = el;
      el.addEventListener("click", setValue);
    };
  };
  function createCopyToClipboard(options = {}) {
    if (isServer) {
      return {
        copy: async () => false,
        status: () => "idle",
        copied: () => false,
        error: () => undefined,
        reset: () => undefined,
      };
    }
    const [status, setStatus] = createSignal("idle", INTERNAL_OPTIONS);
    const [error, setError] = createSignal(undefined, INTERNAL_OPTIONS);
    let timer;
    let disposed = false;
    let current = 0;
    const clearTimer = () => {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    };
    const reset = () => {
      current++;
      clearTimer();
      setStatus("idle");
      setError(undefined);
    };
    const scheduleReset = () => {
      const ms = options.resetAfter ?? 2e3;
      if (!(ms > 0) || ms === Infinity) return;
      timer = setTimeout(() => {
        timer = undefined;
        setStatus("idle");
        setError(undefined);
      }, ms);
    };
    onCleanup(() => {
      disposed = true;
      current++;
      clearTimer();
    });
    const copy = async (data) => {
      const id = ++current;
      clearTimer();
      let failure;
      let ok = true;
      try {
        await writeClipboard(data);
      } catch (e) {
        ok = false;
        failure = e;
      }
      if (disposed || id !== current) return ok;
      if (ok) {
        setError(undefined);
        setStatus("copied");
      } else {
        setError(failure);
        setStatus("error");
      }
      scheduleReset();
      try {
        if (ok) options.onCopied?.(data);
        else options.onError?.(failure);
      } catch (e) {
        console.error(e);
      }
      return ok;
    };
    return { copy, status, copied: () => status() === "copied", error, reset };
  }
  const newClipboardItem = (type, data) => new ClipboardItem({ [type]: data });
  const newItem = newClipboardItem;
  const element = (start = 0, end = 0) => {
    return (node) => {
      const text = node.childNodes[0];
      const range = new Range();
      range.setStart(text, start);
      range.setEnd(text, end);
      const selection = document.getSelection();
      selection.removeAllRanges();
      selection.addRange(range);
    };
  };
  const input = (start, end) => {
    return (node) => {
      node.setSelectionRange(start || 0, end || node.value.length);
    };
  };
  return {
    copyToClipboard,
    createClipboard,
    createCopyToClipboard,
    element,
    input,
    makeClipboard,
    newClipboardItem,
    newItem,
    readClipboard,
    writeClipboard,
  };
}

export {
  instantiate as startCreateCopyToClipboard,
  instantiate as startMakeClipboard,
  instantiate as startCreateClipboard,
} from "./instantiate.js";
