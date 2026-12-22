# Production build soak (2026-12-13)

The audit listed long-lived memory, concurrent load and production latency as unmeasured (README, "Tooling and
deployment"). This measures them on one machine for one app. It is not a deployment: nothing was published or
hosted, and the numbers are for this machine at the load at the time of the run.

**App.** `examples/start`: TanStack Start 2.0.0-rc.10 on Solid 2.0.2, with `.rx` components in its file routes,
built by `compiler/test/start.mjs` (Vite production build) into `compiler/test/.out/start`. `server.mjs` is
`examples/start/serve.mjs` plus one route that reports the heap after a full GC. The app's fake backend
(`people.js`) waits 200 ms per person, so about 200 ms of every person-page latency is that delay, not rendering.

**Run.**

```sh
node compiler/test/start.mjs        # builds the app (and checks it, 11 checks)
node eval/results/pre-application-2026-12-12/followup/deploy-soak/soak.mjs
```

## Results (load average about 2–3 during the run)

| Measure | Result |
| ------- | ------ |
| Server renders | 10,000 in 5 rounds of 2,000, 32 concurrent, over `/`, `/people/1`, `/people/2`, `/people/9`; every response had its `.rx` content; 0 errors |
| Throughput / latency | 203–206 req/s; p50 204–206 ms, p95 211–213 ms, p99 215–220 ms, max 229 ms (the 200 ms is the fake backend) |
| Server heap after GC | 19.2 → 19.1 → 19.2 → 19.0 → 19.1 MB across the rounds (RSS 219–249 MB, not monotonic) |
| Aborted requests | 400 aborted after their headers; the server still answered; heap 19.0 → 23.4 MB (not collected yet at the sample, below the 8 MB bound) |
| Hydration | the production page hydrated with no console error or warning |
| Client navigations | 300 in one document between four `.rx`-backed routes, each showing its page; `.rx` module state kept throughout |
| Client DOM | 94–102 nodes and 19 listeners from the 4th to the 300th navigation |
| Client heap after GC | 2.9 MB (4), 3.6 (50), 3.7 (100), 3.8 (150), 3.9 (200), 4.0 (250), 4.1 MB (300) |

The client heap grows about 2 KB per navigation. A heap snapshot comparison over 400 more navigations
(`HeapProfiler`, objects aggregated by type and name, after two forced GCs) attributes it to:

- V8 code (`InstructionStream`, `TrustedByteArray`, `ProtectedFixedArray`, `Code`): about 590 KB, functions being
  optimised as they get hot;
- Chromium's buffered performance timeline (`LayoutShift`, `LargestContentfulPaint`, `PerformanceEventTiming`,
  `SoftNavigationContext`): about 50 KB.

No application object, closure, array or DOM node is among the growing entries. There is no RX or app leak in
this sample. The trend is engine-side and should level off as tiering completes; a longer run would show that.

## What this does not cover

- One app, one machine, Chromium only (only Chromium is installed for Playwright here; Firefox and WebKit were not
  downloaded). Browser diversity stays unmeasured.
- No real network, TLS, CDN, cold start on a host, or multi-process deployment.
- Minutes, not days. The soak shows no growth over 10,000 requests and 300 navigations. It does not show behaviour
  under long uptime or memory pressure.
- The app is small. A large app's per-request cost and heap are not extrapolated from this one.
