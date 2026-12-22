# @reactivescript/runtime

ReactiveScript's runtime (spec/11 CP-4a): `createApp` and the `__rt` helpers
that compiled `.rx` calls, over Solid. Each helper is a Solid primitive, a
composition of them, or plain JavaScript. It adds no reactive behaviour of
its own; the plain JavaScript is where a rule of the language is kept by
construction: `copy` (a value read out of a library's draft, spec/09
MO-10i) and `lazy` (a getter per part of a JS result that has an accessor
among its parts, MO-10b).

Build the compiler and the runtime together. Compiled modules check the
runtime's `abi` number when they load (spec/11 CP-4f) and stop with a
message if it is not theirs; a module compiled before the number existed is
stopped by the runtime. The number is in
[abi.ts](../ref/compile/abi.ts) and the crate's `RUNTIME_ABI`.

An action that fails with nothing to catch it, a fault in the program, is
printed once with `console.error`, in production too, and is in
`app.asyncError()` (spec/06 AC-7a).

For `effect changes`, the
browser and universal renderers share the registration and disposal logic
in [effect.ts](../ref/compile/effect.ts).

Compiled DOM modules take Solid's `insert` through the runtime's `hole`
as they start. In a development build (Solid's `development` condition)
it compares each text the page hydrates with the server's and warns
`HYDRATION_MISMATCH` when they differ, showing the browser's text
(spec/10 SV-7c). A production build uses Solid's `insert` unchanged.

There is a browser build and a server build, chosen by export condition as
`@solidjs/web` chooses (`browser` → the browser build; `node`, `deno`,
`worker` → the server build; `./web` and `./server` name one explicitly).
Both create the same owners in the same order, so a page the server streamed
hydrates (spec/10).

```js
import { createApp } from "@reactivescript/runtime";
import main from "./app.rx";   // compiled by @reactivescript/compiler (Solid's Vite plugin loads it)

const app = createApp({ root: document.getElementById("app") });
const dispose = app.mount(main(app));
```

Call `dispose()` before replacing the app. Calling the same disposer again
is safe even after the container has been reused.

On the server, an app is a request (spec/10 SV-4): pass it, so a library that
locates a render by Solid's request event (`@solidjs/router` reads the page's
URL from it) sees the request being served:

```js
import { createApp, generateHydrationScript } from "@reactivescript/runtime";   // the server build
import main from "./app.rx";

const app = createApp({ request });   // one app per request
app.stream(main(app), { write: chunk => res.write(chunk), end: () => res.end() });
```

Connect the host's disconnect event to `request.signal` if the server
doesn't already do so. Aborting the request disposes the render, stops
further writes and calls the sink's `end()`. An already aborted request
skips the view. Async work outside Solid needs its own cancellation support.
Omitting `request` uses a placeholder request for `/`.

For multiple independently streamed roots on one page, use a distinct
prefix per root, such as `createApp({ request, renderId: "cart-" })` on
the server and `createApp({ root, renderId: "cart-" })` followed by
`app.mount(main(app), true)` in the browser. Use ASCII letters, digits,
underscores and hyphens, and choose prefixes that cannot overlap. Include
one hydration bootstrap for the page. For a nonce-based CSP, supply the
same per-response nonce to `createApp({ request, renderId, nonce })` and
`generateHydrationScript({ nonce })`.

`compiler/test/ssr-router.mjs` serves `examples/router` this way and hydrates
it in Chromium.

For the client, the compiled templates and runtime must use the same
`solid-js`, `@solidjs/web` and `@solidjs/signals`. Check the [installed
peers](../guide/packages.md#resolution-and-identity) if a linked workspace
renders the first screen but clicking a button leaves it unchanged.

With Vite, `solid({ ssr: true })` compiles `.rx` for each side: build the
client (`entry.js`: `createApp({ root }).mount(main(app), true)`), then the
server (`build.ssr: "src/server.js"`), whose module exports a `render`:

```js
// src/server.js
import { createApp, generateHydrationScript } from "@reactivescript/runtime";
import main from "./main.rx";
export { generateHydrationScript };
export function render(request, sink) { const app = createApp({ request }); app.stream(main(app), sink); }
```

The host writes the client's `index.html` around the stream, with
`generateHydrationScript()` in its head. Solid, the router and this runtime
must be one copy each on the server: as installed packages they are
external to the server build; a linked checkout of Solid is not, so name
them in `ssr.external` (otherwise the compiled templates and the runtime
render with two copies of Solid, and nothing hydrates). The runtime warns
once when a stream's first chunk has markup and no hydration key: hydration
may fail, and two copies of Solid is the likely cause to check first; a
page that renders some markup without keys on purpose, or whose keys come
in a later chunk, sees the same warning. The Vite suite
(`compiler/test/vite.mjs router-ssr`) builds and serves it this way.

A JS module's error class declared in its `.d.rx` (`export error NotFound`) crosses to the client as itself when the
program awaits the rejection (spec/10 SV-5a). A library that serializes a rejection itself first, as
`@solidjs/router`'s `query` cache does, needs the adapter around the function it caches:

```js
import { sendErrors } from "@reactivescript/runtime";
export const getPerson = query(sendErrors(fetchPerson), "person");
```

It marks only instances of classes the rendering app declares, during its request; on the client it is the function
itself. Without it the router's cache sends the error redacted.

A JS host can render `.rx` components itself (spec/11 CP-4d): import the
module with `?rx-lib` and import its components:

```tsx
import { PersonCard } from "./pages.rx?rx-lib";
export default () => <PersonCard id="1" />;
```

(or `components(pages)` over the default export, `import pages from
"./pages.rx?rx-lib"`). `rx-tsc` types these imports from the `.rx` module,
so a wrong prop is a type error in the TSX; for a TypeScript without `.rx`
support, add `"types": ["@reactivescript/runtime/rx-lib"]` and they are
untyped.

On the client they share one app; on the server, one per request, found
through Solid's request event, so module state is per request. A server render
outside any request throws instead of sharing one app across renders: render
inside the framework's request, or pass the app, `components(pages,
createApp({ request }))`. TanStack
Start's file routes use this (`examples/start`).

A JS module can also call an `.rx` module's functions (spec/11 CP-4e), as a
package's own JavaScript does when its classes' methods are the package's
hooks: `functions(lib).useParams(opts)` runs the export under the app that is
rendering (the mount, stream or CP-4d component above the call), so it shares
that app's module instance and contexts. With none above it, the client uses
the page's one app and the server the request's; outside both the server
throws. Pass the app to choose it: `functions(lib, app)`.

Solid is a peer: `solid-js`, `@solidjs/web` and `@solidjs/signals` (the
runtime reads owner context from `@solidjs/signals`, which `solid-js` runs on;
with pnpm, add it to the app).

The source is the reference's runtime, `ref/compile/rt-web.ts` and
`rt-server.ts`, the one every scenario runs on; `npm run build` transpiles it
to `dist/` with its declarations. `npm test` checks both builds and renders
a program compiled by the crate on the server build (it needs the compiler's
Node-API build: `npm run build` in `../compiler`).

Releases: as `@reactivescript/compiler`'s (`../compiler/README.md`,
Releasing), by the `runtime` workflow, tagged `runtime-v<version>`.
