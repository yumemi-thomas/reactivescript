// Test-only: two of the package's internals that client suites import by file (../src/flightData, ../src/utils), in
// the rx run. They are the browser build's copies, the ones its entry imports (checked: no second instance answers).
// Only client suites load this file; the browser build cannot load on the server (its templates are client-only).
import make from "@rx-ports/tanstack-solid-router";
import browserMake from "../dist/browser/index.js";
if (browserMake !== make) throw new Error("internals: @rx-ports/tanstack-solid-router did not resolve to its browser build");
export { applyResponseMetadata, setupFlightDataConsumer } from "../dist/browser/upstream/flightData.js";
export { useIntersectionObserver } from "../dist/browser/upstream/utils.js";
