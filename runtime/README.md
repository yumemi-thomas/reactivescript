# @reactivescript/runtime

ReactiveScript's runtime (spec/11 CP-4a): `createApp` and the helpers
that compiled `.rx` imports by name (CP-4b), over Solid. Each helper is a Solid primitive, a
composition of them, or plain JavaScript. It adds no reactive behaviour of
its own; the plain JavaScript is where a rule of the language is kept by
construction: `copy` (a value read out of a library's draft, spec/09
MO-10i) and `lazy` (a getter per part of a JS result that has an accessor
among its parts, MO-10b).

There is a browser build and a server build, chosen by export condition as
`@solidjs/web` chooses (`browser` → the browser build; `node`, `deno`,
`worker` → the server build; `./web` and `./server` name one explicitly).
Both create the same owners in the same order, so a page the server streamed
hydrates (spec/10).

```js
import { createApp } from "@reactivescript/runtime";
import main from "./app.rx";   // compiled by @reactivescript/compiler (Solid's Vite plugin loads it)

const app = createApp({ root: document.getElementById("app") });
app.mount(main(app));
```

An effect whose apply changes what the effect reads — through a handler prop, another module's action, a setter
JavaScript made, a callback a microtask delivers: the loops the checker cannot see — would run for ever before the page
got a turn. The runtime counts (spec/02 C-3c), in a development build and in a production build: at 1,000 runs in one
turn of the page the effect is not run again in that turn, and an `Error` whose `code` is `"EFFECT_LOOP"` is reported
on the page's `error` event (`reportError`: the console, and what listens for uncaught errors), naming the effect's
module, line and inputs. `createApp({ root, effectLoopLimit: 10000 })` sets another count (`Infinity`: none), for a
program that does deliver more changes than that in one turn. The server build takes the option and applies no effect.

On the server, an app is a request (spec/10 SV-4): pass it, so a library that
locates a render by Solid's request event (`@solidjs/router` reads the page's
URL from it) sees the request being served:

```js
import { createApp, generateHydrationScript } from "@reactivescript/runtime";   // the server build
import main from "./app.rx";

const app = createApp({ request });   // one app per request: a Fetch API `Request`
app.stream(main(app), { write: chunk => res.write(chunk), end: () => res.end() });
```

`request` is a Fetch API `Request` (what Solid's request event holds; `createApp` refuses anything else, saying so).
Node's `http` gives its own request object: make one, ``new Request(new URL(req.url, `http://${req.headers.host}`), { method: req.method, headers })``. `compiler/test/ssr-router.mjs` serves `examples/router` this way and hydrates
it in Chromium.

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

What crosses from the server to the page is what the program declares (spec/12 SF-6b): a failure of a class the
module declares (`export error NotFound(id)`) arrives as itself, with its fields; anything else — a plain `Error("db
down")` thrown by the server's code — reaches the page as a failure whose message is `Internal Server Error` (Solid's
redaction: a server's own messages are not the page's to show). Declare the classes a page shows. That holds for a
`server fn` too, served or called over the wire, for an `.rx` class (`error TooLong(n)`) and for a JS class its
`.d.rx` declares, and a typed `catch` takes them alike in a development and a production build: a class is known by its
declaration (the module's path below its package and its name), the same on both sides. A value the wire cannot carry
(a `Date`, a class instance, a function, in a server fn's arguments or result) is the program's error, `WIRE_VALUE`,
named — the fn and the value's path — in a production build as in a development one, and printed on the server.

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

On the client they share the page's app (the first made in the page: an `.rx`
program's `createApp`, or one the runtime makes at first use, which a program
that starts later takes over). On the server it is the request's, found through
Solid's request event, and outside a request the render's: one per
`renderToString` or `renderToStream`, found through the owner, so a plain
render works and no two renders share module state (spec/09 MO-13g). A
request's state lasts as the request does: its renders hold it, it is released
when a turn of the event loop passes with none of them open, and a use after
that throws rather than read disposed state. A host that renders twice in one
request with an `await` between holds it: `const release = holdRequest()` inside
the request event, `release()` when the request is answered. A use
outside any render and any request throws instead of sharing one app across the
process: use it in a render, inside `provideRequestEvent`, or pass the app,
`components(pages, createApp({ request }))`. TanStack
Start's file routes use this (`examples/start`).

A package written in `.rx` and built by `rx-lib` (spec/09 MO-13e) is a Solid library to JavaScript through
`library(factory, name)`, or `primitives(factory, name, refs, stateless)` where a fn hands out its parts (spec/09 MO-13i): each export of the compiled module as a function bound the same way — to the page's app; on
the server to the request's, else the render's — with the module instantiated at its first use in a root of its own,
whose id is the module's name (spec/09 MO-13h): it is not disposed with whatever read it first, and its nodes have the
same ids on both sides. An `.rx` program in the same page has the same instance. A package's `index.js` calls it; an
app does not.

Finding the render's root owner is not something Solid 2 publishes. The runtime reads it from Solid's internals, in
one file (`ref/compile/solid-internals.ts`, which lists the four things read), holds what it finds against Solid's public
`getHydrationWriter()`, and throws — naming the installed Solid's version and what is missing — where they disagree;
it never falls back to one app for the process. `node test.mjs` asserts those internals against the installed Solid
and, where it is built, the pinned one (`SOLID_NEXT`, or `../../solid-next`).

The peer range is `>2.0.4`: the package is built and tested on Solid at the pin, which is ahead of npm's 2.0.4, and
its test does not pass on 2.0.4 (on 2026-12-02, six checks: hydration keys in server-rendered HTML, and the values hot
replacement keeps). A client-rendered app runs on npm's 2.0.4 (README's *Install* installs it with
`--legacy-peer-deps`). `node npm.mjs` runs the same test on npm's newest Solid: every check passes where that release
is in the range; where it is not, the job holds the range to it — a release the test passes on that the range leaves
out fails the job.

The browser build is two files (2026-12-02): `dist/web.dev.js` for the `development` condition (where Solid's own is
its development build) and `dist/web.js` for every other. Every development-only part — the words' checks
(`FALSE_WORD`, the re-ask audit, spec/09 MO-15a, MO-15d), the lending guard (MO-10i), the values `EFFECT_LOOP` names
(spec/02 C-3c), the keys and hot replacement (spec/14) — is behind Solid's `DEV`; in `web.js` `DEV` is written as
undefined, which it is in Solid's production build, so those parts are not in the file and a production bundle does
not carry them. `build.mjs` refuses a `web.js` that still holds one of their messages.

Not on npm at this version: `node scripts/pack-local.mjs` (the repository's) packs it with the compiler and the
language server, as README's *Install* says.

Solid is a peer: `solid-js`, `@solidjs/web` and `@solidjs/signals` (the
runtime reads owner context from `@solidjs/signals`, which `solid-js` runs on;
with pnpm, add it to the app).

The source is the reference's runtime, `ref/compile/rt-web.ts` and
`rt-server.ts`, the one every scenario runs on; `npm run build` transpiles it
to `dist/` with its declarations. `npm test` checks both builds and renders
a program compiled by the crate on the server build (it needs the compiler's
Node-API build: `npm run build` in `../compiler`).

Not yet: the server build's `stream` takes no request (it provides a
placeholder one); a framework's request handling is to come.

Releases: as `@reactivescript/compiler`'s (`../compiler/README.md`,
Releasing), by the `runtime` workflow, tagged `runtime-v<version>`.
