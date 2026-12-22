# Host review

Each row links to a production helper. **P** platform, **A** algorithm or forwarding, **R** Solid runtime, **M** RX migration candidate, **S** split after timing tests, **B** boundary review first. The verdict applies to the primary responsibility. See [method and findings](README.md).

The final columns count unverified rows and distinct declaration locations with type mismatches. A dash indicates an internal JS helper without a sibling .d.rx.

## solid-primitives

| Helper | Decision | Reason or follow-up | Unverified | Mismatched |
|---|---|---|---:|---:|
| [a11y-platform.js](../solid-primitives/src/a11y-platform.js) | S | Keep DOM registration and unique IDs. Separate required-state subscriptions from region construction. | 6 | 0 |
| [active-element-platform.js](../solid-primitives/src/active-element-platform.js) | P | Capture focus and blur with matching disposers. | 0 | 0 |
| [analytics-platform.js](../solid-primitives/src/analytics-platform.js) | B | initialize hands its plugins to its handler after the call, as declared (rx-verify checks it). Keep the Solid provider. | 0 | 0 |
| [analytics/relay-platform.js](../solid-primitives/src/analytics/relay-platform.js) | A | Translate provider payloads and wrap data. | 2 | 0 |
| [animation-platform.js](../solid-primitives/src/animation-platform.js) | S | Keep Web Animations calls. Review follow and untilStopped for cancellation on retarget. | 11 | 0 |
| [async-platform.js](../solid-primitives/src/async-platform.js) | S | Retain stream and abort mechanics. Separate retry and previous-value aggregation. | 6 | 0 |
| [bounds-platform.js](../solid-primitives/src/bounds-platform.js) | S | Keep measurement observers. Test target replacement before moving the bounds memo. | 1 | 0 |
| [broadcast-channel-platform.js](../solid-primitives/src/broadcast-channel-platform.js) | R | Shared channel reference counting depends on owner cleanup. | 1 | 0 |
| [builder-platform.js](../solid-primitives/src/builder-platform.js) | A | Forward numeric built-ins. | 5 | 0 |
| [clipboard-platform.js](../solid-primitives/src/clipboard-platform.js) | S | Keep clipboard permissions and reads. Review copy state and effect lifetime. | 4 | 0 |
| [connectivity-platform.js](../solid-primitives/src/connectivity-platform.js) | S | Keep navigator events and singleton sharing. Move local online state first. | 4 | 0 |
| [context-platform.js](../solid-primitives/src/context-platform.js) | R | Construct dynamic Solid contexts and providers. | 1 | 0 |
| [controlled-platform.js](../solid-primitives/src/controlled-platform.js) | R | Allocate heterogeneous tuples of named signals and controls at runtime. | 4 | 0 |
| [cookies-platform.js](../solid-primitives/src/cookies-platform.js) | S | Keep server cookie IO. Separate theme synchronization and subscriptions. | 1 | 0 |
| [cursor-platform.js](../solid-primitives/src/cursor-platform.js) | S | Keep document cursor restoration. Review pointer state and nested owner ordering. | 5 | 0 |
| [date-platform.js](../solid-primitives/src/date-platform.js) | S | Keep date conversion and polling clocks. Separate derived calendar state. | 12 | 0 |
| [deep-platform.js](../solid-primitives/src/deep-platform.js) | R | Preserve lazy memo identity under the caller's owner. | 1 | 0 |
| [destructure-platform.js](../solid-primitives/src/destructure-platform.js) | R | Cache per-property memos using proxies and captured owners. | 1 | 0 |
| [devices-platform.js](../solid-primitives/src/devices-platform.js) | P | RX owns the snapshots. The host guards against out-of-order device events and retains Solid equality semantics. | 0 | 0 |
| [dismissable-platform.js](../solid-primitives/src/dismissable-platform.js) | S | Retain layer stack and outside events. Test nested dismissal and cleanup before extracting state. | 3 | 0 |
| [drag-drop-platform.js](../solid-primitives/src/drag-drop-platform.js) | S | Keep drag contexts and geometry. Review reactive projection and scroll tracking. | 12 | 0 |
| [event-platform.js](../solid-primitives/src/event-platform.js) | R | Preserve owner-bound dispatch and grouped listener lifetimes. | 7 | 0 |
| [event-bus-platform.js](../solid-primitives/src/event-bus-platform.js) | S | Keep dynamic channels. Review stack, queued delivery and cleanup ordering. | 8 | 0 |
| [event-dispatcher-platform.js](../solid-primitives/src/event-dispatcher-platform.js) | P | Dispatch custom events through host props. | 1 | 0 |
| [event-iterator.js](../solid-primitives/src/event-iterator.js) | P | Adapt event subscriptions to cancellable async iterators. | – | – |
| [event-props-platform.js](../solid-primitives/src/event-props-platform.js) | R | Allocate signals from event names at runtime. | 2 | 0 |
| [favicon-platform.js](../solid-primitives/src/favicon-platform.js) | S | Keep canvas drawing and link mutation; the player (clock, frame, playing) is host state. Separate scheme state. | 2 | 0 |
| [fields.js](../solid-primitives/src/fields.js) | R | Lazily allocate per-field signals only on observed reads. | – | – |
| [filesystem-platform.js](../solid-primitives/src/filesystem-platform.js) | S | Keep adapter IO and virtual tree operations. Review cache invalidation and watcher disposal. | 14 | 0 |
| [floating-platform.js](../solid-primitives/src/floating-platform.js) | P | Keep DOM geometry, resize observers and auto-update cleanup. | 2 | 0 |
| [flux-store-platform.js](../solid-primitives/src/flux-store-platform.js) | R | Preserve Solid store drafts and dynamically keyed actions. | 1 | 0 |
| [focus-platform.js](../solid-primitives/src/focus-platform.js) | S | Keep DOM traversal, radio groups and focus events. Review managed focus state. | 16 | 0 |
| [form-platform.js](../solid-primitives/src/form-platform.js) | S | Keep form bindings. Review validation roots and reset ordering. | 8 | 0 |
| [fullscreen-platform.js](../solid-primitives/src/fullscreen-platform.js) | S | Keep fullscreen calls. Separate observed state and target changes. | 3 | 0 |
| [gestures-platform.js](../solid-primitives/src/gestures-platform.js) | P | Normalize pointer events and detach gesture listeners. | 4 | 0 |
| [graphql-platform.js](../solid-primitives/src/graphql-platform.js) | S | Keep multipart encoding and requests. Review cancellation and memo lifetimes. | 2 | 0 |
| [handler.js](../solid-primitives/src/handler.js) | B | Audit callback identity and recursive continuation for synchronous invocation during setup. | 0 | 0 |
| [history-platform.js](../solid-primitives/src/history-platform.js) | S | Keep restore suppression until store timing is tested. Extract timeline derivation. | 2 | 0 |
| [i18n-platform.js](../solid-primitives/src/i18n-platform.js) | A | Dictionary substitution, tag parsing and property proxies. | 7 | 0 |
| [idle-platform.js](../solid-primitives/src/idle-platform.js) | P | Synchronous command ordering, timers and DOM listeners. RX derives idle and prompted flags. | 0 | 0 |
| [inert.js](../solid-primitives/src/inert.js) | P | Hide and restore DOM subtrees with scoped teardown. | – | – |
| [input-mask-platform.js](../solid-primitives/src/input-mask-platform.js) | A | Transform masks and input selections. | 1 | 0 |
| [instantiate.js](../solid-primitives/src/instantiate.js) | B | Split generic setup and synchronous invocation contracts. Check action arguments at each call. | 2 | 0 |
| [interaction-platform.js](../solid-primitives/src/interaction-platform.js) | P | Shadow DOM event origins and outside interaction listeners. | 10 | 0 |
| [intersection-observer-platform.js](../solid-primitives/src/intersection-observer-platform.js) | S | Keep observer pooling. Review viewport entry store and effect cleanup. | 7 | 0 |
| [jsx-tokenizer-platform.js](../solid-primitives/src/jsx-tokenizer-platform.js) | R | Construct and identify Solid children and component tokens. | 1 | 0 |
| [keyboard-platform.js](../solid-primitives/src/keyboard-platform.js) | S | Keep document listener multiplexing. Review sequence state and owner release. | 9 | 0 |
| [keyed-platform.js](../solid-primitives/src/keyed-platform.js) | R | Retain keyed mapping, identity and fallback semantics. | 10 | 0 |
| [lifecycle-platform.js](../solid-primitives/src/lifecycle-platform.js) | R | Bridge owner capture and settled timing. | 4 | 0 |
| [list-platform.js](../solid-primitives/src/list-platform.js) | R | Preserve per-key owners and reconciliation during reordering. | 1 | 0 |
| [location-platform.js](../solid-primitives/src/location-platform.js) | S | Keep geolocation IO. Separate local coordinate and error state. | 9 | 0 |
| [map-platform.js](../solid-primitives/src/map-platform.js) | R | Retain collection constructors and per-key invalidation. | 3 | 0 |
| [marker-platform.js](../solid-primitives/src/marker-platform.js) | S | Keep text matching and DOM markers. Review marker roots and their disposal. | 1 | 0 |
| [masonry-platform.js](../solid-primitives/src/masonry-platform.js) | S | Keep measured layout and keyed identity. Review layout memo invalidation. | 1 | 0 |
| [media-platform.js](../solid-primitives/src/media-platform.js) | S | Keep matchMedia and shared listeners. Separate local query state. | 5 | 0 |
| [mediastream-platform.js](../solid-primitives/src/mediastream-platform.js) | P | RX handles source replacement and cancellation. Keep browser capture, track release and Web Audio in the host. | 0 | 0 |
| [memo-platform.js](../solid-primitives/src/memo-platform.js) | R | Preserve reaction ownership, previous-value semantics and lazy cache identity. | 7 | 0 |
| [mouse-platform.js](../solid-primitives/src/mouse-platform.js) | S | Keep pointer listeners and geometry. Review inside and position state. | 5 | 0 |
| [mutable-platform.js](../solid-primitives/src/mutable-platform.js) | R | Preserve proxy-based mutable access and per-property tracking. | 1 | 0 |
| [mutation-observer-platform.js](../solid-primitives/src/mutation-observer-platform.js) | R | Preserve observer instance ownership and batched target registration. | 1 | 0 |
| [not-ready.js](../solid-primitives/src/not-ready.js) | R | Throw the Solid readiness sentinel. | 1 | 0 |
| [notification-platform.js](../solid-primitives/src/notification-platform.js) | S | Keep Notification API calls. Review permission signals and optimistic state. | 4 | 0 |
| [orientation-platform.js](../solid-primitives/src/orientation-platform.js) | S | Keep screen listeners. Separate orientation state and cleanup. | 2 | 0 |
| [page-utilities-platform.js](../solid-primitives/src/page-utilities-platform.js) | S | Keep page visibility and navigation events. Review reactive blocking conditions. | 3 | 0 |
| [pagination-platform.js](../solid-primitives/src/pagination-platform.js) | S | Keep focus and scrolling. Review current page and button derivations. | 8 | 0 |
| [permission-platform.js](../solid-primitives/src/permission-platform.js) | P | Bridge permissions queries and listener disposal to the owner. | 2 | 0 |
| [platform-host.js](../solid-primitives/src/platform-host.js) | P | Detect platform capabilities and environment. | 2 | 0 |
| [playback-platform.js](../solid-primitives/src/playback-platform.js) | P | Bind media elements, frame callbacks and native playback controls. | 5 | 0 |
| [pointer-platform.js](../solid-primitives/src/pointer-platform.js) | S | Keep per-pointer event registration. Review pointer list state and cancellation. | 5 | 0 |
| [post-message-platform.js](../solid-primitives/src/post-message-platform.js) | S | Keep cross-window messages. Review listener effects and last message state. | 1 | 0 |
| [presence-platform.js](../solid-primitives/src/presence-platform.js) | S | Keep animation event timing. Review stage changes during interrupted exit. | 2 | 0 |
| [promise-platform.js](../solid-primitives/src/promise-platform.js) | S | Keep Promise races and timers. Review temporary roots for waitFor cancellation. | 2 | 0 |
| [props-platform.js](../solid-primitives/src/props-platform.js) | R | Keep getter-preserving object merges, memo traps and proxies. | 8 | 0 |
| [queue-platform.js](../solid-primitives/src/queue-platform.js) | A | Queue operations, comparison, validation and job wrappers. | 5 | 0 |
| [raf-platform.js](../solid-primitives/src/raf-platform.js) | S | Keep frame scheduling and shared loop. Review counters and pause semantics. | 7 | 0 |
| [range-platform.js](../solid-primitives/src/range-platform.js) | R | Preserve per-item roots and disposal when ranges shrink. | 3 | 0 |
| [refs-platform.js](../solid-primitives/src/refs-platform.js) | R | Preserve Solid child resolution, chained refs and mount cleanup. | 1 | 0 |
| [resize-platform.js](../solid-primitives/src/resize-platform.js) | P | Bridge ResizeObserver, viewport and element measurement. | 8 | 0 |
| [rootless-platform.js](../solid-primitives/src/rootless-platform.js) | R | Preserve detached roots, pooling and reference-counted disposal. | 8 | 0 |
| [roving.js](../solid-primitives/src/roving.js) | S | Keep DOM navigation. Review active tab state and registration order. | 2 | 0 |
| [scheduled-platform.js](../solid-primitives/src/scheduled-platform.js) | R | Keep observer invalidation, equality and deferred scheduling. | 7 | 0 |
| [script-loader-platform.js](../solid-primitives/src/script-loader-platform.js) | P | Insert script elements and clean up reactive host bindings. | 1 | 0 |
| [scroll-platform.js](../solid-primitives/src/scroll-platform.js) | S | Keep document locks and scroll listeners. Review shared position state. | 8 | 0 |
| [selection-platform.js](../solid-primitives/src/selection-platform.js) | S | Keep native ranges. Review selection state and update direction. | 1 | 0 |
| [sensors-platform.js](../solid-primitives/src/sensors-platform.js) | S | Keep device listeners. Separate signal updates from permission handling. | 2 | 0 |
| [set-platform.js](../solid-primitives/src/set-platform.js) | R | Preserve weak collection semantics and tracked membership. | 5 | 0 |
| [share-platform.js](../solid-primitives/src/share-platform.js) | S | Keep popup and navigator IO. Review pending, failure and close state. | 4 | 0 |
| [signal-platform.js](../solid-primitives/src/signal-platform.js) | S | Preserve controlled setter semantics. Review toggle guards and server overrides. | 4 | 0 |
| [singleton-owner.js](../solid-primitives/src/singleton-owner.js) | R | Share detached browser ownership with server fallback. | – | – |
| [socket-platform.js](../solid-primitives/src/socket-platform.js) | S | Keep WebSocket transport. Review reconnect, heartbeat and message state. | 10 | 0 |
| [sortable-platform.js](../solid-primitives/src/sortable-platform.js) | R | Preserve Solid projection and writable list identity. | 6 | 0 |
| [spring-platform.js](../solid-primitives/src/spring-platform.js) | S | Keep integration math and frame timing. Review target tracking and settling. | 10 | 0 |
| [sse-platform.js](../solid-primitives/src/sse-platform.js) | S | Keep channel and iterator transport. Review URL changes, retry and teardown. | 9 | 0 |
| [sse/worker-platform.js](../solid-primitives/src/sse/worker-platform.js) | P | Bridge worker endpoints and channel keys. | 2 | 0 |
| [sse/worker-handler-platform.js](../solid-primitives/src/sse/worker-handler-platform.js) | P | Install worker message handlers. | 1 | 0 |
| [state-machine-platform.js](../solid-primitives/src/state-machine-platform.js) | S | Keep callable transition properties. Review payload signal and synchronous transition loop. | 2 | 0 |
| [static-platform.js](../solid-primitives/src/static-platform.js) | R | Preserve synchronous unobserved fields and derived store semantics. | 3 | 0 |
| [storage-platform.js](../solid-primitives/src/storage-platform.js) | S | Keep storage IO and cross-tab events. Review restoration and write-back timing. | 16 | 0 |
| [storage-methods.js](../solid-primitives/src/storage-methods.js) | A | Compose storage adapters and cookie serialization. | – | – |
| [storage/tauri-platform.js](../solid-primitives/src/storage/tauri-platform.js) | P | Bridge Tauri file persistence. | 1 | 0 |
| [styles-platform.js](../solid-primitives/src/styles-platform.js) | P | Measure CSS units using DOM probes and cleanup. | 3 | 0 |
| [timer-platform.js](../solid-primitives/src/timer-platform.js) | S | Keep clocks and scheduling. Review changing delays and counter state. | 12 | 0 |
| [transition-group-platform.js](../solid-primitives/src/transition-group-platform.js) | R | Preserve render-effect timing and keyed exit identity. | 1 | 0 |
| [trigger-platform.js](../solid-primitives/src/trigger-platform.js) | R | Invalidate observers by key and reclaim unused cache entries. | 3 | 0 |
| [tween-platform.js](../solid-primitives/src/tween-platform.js) | P | Request and cancel animation frames and preserve the result accessor. RX owns scheduling and interpolation. | 0 | 0 |
| [upload-platform.js](../solid-primitives/src/upload-platform.js) | S | Keep file picking and request IO. Review progress store and abort transitions. | 6 | 0 |
| [upload-files.js](../solid-primitives/src/upload-files.js) | P | Convert file lists and allocate object URLs. | 1 | 0 |
| [url-platform.js](../solid-primitives/src/url-platform.js) | S | Keep URL classes and history integration. Review parameter tracking and shared scope. | 13 | 0 |
| [utils-platform.js](../solid-primitives/src/utils-platform.js) | B | Review pure invoke and chainOf for synchronous calls. Keep owner-aware utilities. | 24 | 0 |
| [utils/color-platform.js](../solid-primitives/src/utils/color-platform.js) | A | Color parsing, conversions and formatting. | 15 | 0 |
| [utils/immutable-platform.js](../solid-primitives/src/utils/immutable-platform.js) | A | Fresh-copy edits, reflection and array operations. Review update API separately. | 9 | 0 |
| [vibrate-platform.js](../solid-primitives/src/vibrate-platform.js) | S | Keep hardware and timers. Test pending writes against synchronous running flag before extraction. | 3 | 0 |
| [virtual-platform.js](../solid-primitives/src/virtual-platform.js) | S | Keep measurement and DOM mounting. Review visible range and scroll effects. | 3 | 0 |
| [workers-platform.js](../solid-primitives/src/workers-platform.js) | S | Keep worker creation and transfer. Review pool state and query disposal. | 4 | 0 |
| [workers/worker-platform.js](../solid-primitives/src/workers/worker-platform.js) | S | Keep worker transport. Verify effect root cleanup on cancellation. | 1 | 0 |

## ui-sdk

| Helper | Decision | Reason or follow-up | Unverified | Mismatched |
|---|---|---|---:|---:|
| [attributes.js](../ui-sdk/src/attributes.js) | R | Keep primitive-keyed contexts, lazy prop merging and server sibling order. | 2 | 0 |
| [core.js](../ui-sdk/src/core.js) | A | Forward pinned Core behavior and types. Check sdkToast declaration. | 160 | 0 |
| [field-host.js](../ui-sdk/src/field-host.js) | S | Keep lazy spreads and ID precedence. Review controlBindings dependency reads. | 8 | 0 |
| [hooks-host.js](../ui-sdk/src/hooks-host.js) | S | Keep Core subscriptions. Review deferred initial reload and cancellation during hydration. | 7 | 0 |
| [host.js](../ui-sdk/src/host.js) | S | Keep store snapshots and element binding. Review delivery writes inside createMemo and detached marks. | 19 | 0 |
| [list-host.js](../ui-sdk/src/list-host.js) | R | Keep synchronous child registration for SSR and portal identity. Check itemPart and portal types. | 23 | 0 |
| [overlay-host.js](../ui-sdk/src/overlay-host.js) | S | Keep live proxy identity. Review cancellation before the confirmation microtask. | 4 | 0 |
| [popup-host.js](../ui-sdk/src/popup-host.js) | S | Keep portal placement and weak controller keys. Review registration races and sheet target state. | 6 | 0 |
| [primitive-host.js](../ui-sdk/src/primitive-host.js) | R | Keep dynamic tags and contexts. Preserve delegation to compiled makeRoot and makePart. | 1 | 0 |
| [text-host.js](../ui-sdk/src/text-host.js) | P | Keep native input restoration after rejected edits and IME composition. | 7 | 0 |
| [utilities.js](../ui-sdk/src/utilities.js) | A | Forward framework-independent Core utilities unchanged. | 70 | 0 |
