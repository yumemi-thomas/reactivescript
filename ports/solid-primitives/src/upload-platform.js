import { transformFiles } from "./upload-files.js";
import { createStore, onCleanup } from "solid-js";
import { isServer } from "@solidjs/web";

export function pickFiles(multiple, accept, receive) {
  const input = document.createElement("input");
  input.type = "file";
  input.multiple = multiple;
  input.accept = accept;
  const change = event => {
    event.preventDefault();
    event.stopPropagation();
    const files = transformFiles(input.files);
    input.removeEventListener("change", change);
    input.remove();
    receive(files);
  };
  input.addEventListener("change", change);
  input.click();
}
export function dropRef({ ref, ...state }) {
  return Object.assign(ref, state);
}
export function uploadRef(receive) {
  if (isServer) return () => {};
  let element;
  const change = async event => {
    const input = event.currentTarget;
    try { await receive(transformFiles(input.files)); }
    finally { input.value = ""; }
  };
  const clear = () => element?.removeEventListener("change", change);
  onCleanup(clear);
  return input => {
    clear();
    element = input;
    input.addEventListener("change", change);
  };
}

export function store() {
  const [files, set] = createStore([]);
  return {
    files,
    replace: next => set(() => next),
    patch: (i, patch) => set(draft => { Object.assign(draft[i], patch); }),
    remove: match => set(draft => {
      const i = draft.findIndex(match);
      if (i !== -1) draft.splice(i, 1);
    }),
  };
}
export const controller = () => new AbortController();
export const aborted = reason => reason instanceof DOMException && reason.name === "AbortError";
export async function startRequest(send, file, signal, progress, success, failure) {
  try {
    const response = await send(file, progress, signal);
    success(response);
    return response;
  } catch (error) {
    failure(error);
  }
}
export const all = (files, send) => Promise.allSettled(files.map(send)).then(results =>
  results.map(result => result.status === "fulfilled" ? result.value : undefined));

export function sender(url, fieldName, headers, progress) {
  return (file, onProgress, signal) => {
    let cancel;
    return new Promise((resolve, reject) => {
      if (signal.aborted) {
        reject(new DOMException("Upload aborted", "AbortError"));
        return;
      }
      const formData = new FormData();
      formData.append(fieldName, file.file, file.name);
      const xhr = new XMLHttpRequest();
      cancel = () => xhr.abort();
      signal.addEventListener("abort", cancel, { once: true });
      xhr.upload.addEventListener("progress", (e) => {
        if (e.lengthComputable) {
          onProgress(progress(e.loaded, e.total));
        }
      });
      xhr.addEventListener("load", () => {
        if (xhr.status >= 200 && xhr.status < 300) {
          let parsed = xhr.responseText;
          try {
            parsed = JSON.parse(xhr.responseText);
          } catch {}
          resolve(parsed);
        } else {
          reject(new Error(`HTTP ${xhr.status}: ${xhr.statusText}`));
        }
      });
      xhr.addEventListener("error", () => reject(new Error("Network error during upload")));
      xhr.addEventListener("abort", () => reject(new DOMException("Upload aborted", "AbortError")));
      xhr.open("POST", url);
      for (const [k, v] of Object.entries(headers)) {
        if (formData instanceof FormData && k.toLowerCase() === "content-type") continue;
        xhr.setRequestHeader(k, v);
      }
      xhr.send(formData);
    }).finally(() => {
      if (cancel) signal.removeEventListener("abort", cancel);
    });
  };
}

