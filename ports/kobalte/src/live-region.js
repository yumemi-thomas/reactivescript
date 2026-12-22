// DOM implementation of Kobalte LiveAnnouncer. Based on React Spectrum.
// Apache-2.0, Copyright 2020 Adobe. See NOTICE.
const regions = new WeakMap();
function createRegion(document, style) {
  const root = document.createElement("div");
  root.dataset.liveAnnouncer = "true";
  Object.assign(root.style, style);
  const makeLog = mode => {
    const log = document.createElement("div");
    log.setAttribute("role", "log");
    log.setAttribute("aria-live", mode);
    log.setAttribute("aria-relevant", "additions");
    root.append(log);
    return { log, timers: new Set() };
  };
  const region = { root, assertive: makeLog("assertive"), polite: makeLog("polite") };
  document.body.prepend(root);
  regions.set(document, region);
  return region;
}

export function appendMessage(message, mode, timeout, style) {
  const region = regions.get(document) ?? createRegion(document, style);
  const { log, timers } = region[mode];
  const item = document.createElement("div");
  item.textContent = message;
  log.append(item);
  if (message === "") return;
  const timer = setTimeout(() => {
    item.remove();
    timers.delete(timer);
  }, timeout);
  timers.add(timer);
}

export function clearMessages(mode) {
  const region = regions.get(document);
  if (!region) return;
  const { log, timers } = region[mode];
  for (const timer of timers) clearTimeout(timer);
  timers.clear();
  log.replaceChildren();
}

export function destroyRegion() {
  const region = regions.get(document);
  if (region) {
    clearMessages("assertive");
    clearMessages("polite");
    region.root.remove();
    regions.delete(document);
  }
}
