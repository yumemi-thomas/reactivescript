// Reviewed browser lifecycle probes (rx-verify-browser, Chromium), independent of the records: each host's exported
// names that its `.browser.mjs` must verify. The audit replays them; a run that cannot start Chromium fails the audit
// (exit 2 from the runner), it is never counted as passing.
export const browser = {
  "solid-primitives/favicon-platform.js": ["bind", "animate", "animation", "schemeReader", "listenScheme", "schemeController", "draw", "paint"],
  "solid-primitives/floating-platform.js": ["startMakeAutoUpdate"],
  "solid-primitives/keyboard-platform.js": ["intercept", "eventStream", "keyStream", "ordered", "registry", "bindMany"],
  "solid-primitives/playback-platform.js": ["audio", "video", "configure", "observe"],
}
