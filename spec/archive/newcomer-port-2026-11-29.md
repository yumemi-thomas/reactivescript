# A newcomer's port, and what came of it (2026-11-29)

A Solid developer ported SolidStart's HackerNews fixture to `.rx` on dd8e8837 and kept a friction log
(`rx-newcomer.noindex/FRICTION.md`, outside the repository: 36 entries, each with what was written, what happened and
what was written instead). This records what each entry became. Where a fix is in the tree, its rule and scenario say
the rest; where a decision is the user's, it is written up here with what was found, and nothing was guessed.

## Fixed

| entry | what it was | what it is now |
| --- | --- | --- |
| 25 | `rx-tsc` passed a page the host's view renders with no boundary above it; `vite build` refused it (21 `UNHANDLED_FAILURE` at `host.d.rx:10`) | `rx-tsc` checks each host declaration's view as the build does (09 MO-14e); the same 21 there, on the app as copied |
| 21 | `import { getStories } from "./api.rx"` in a `.ts`: `rx-tsc` accepted it, the build failed `MISSING_EXPORT` | `ENTRY_NAMED_IMPORT` in `rx-tsc` (11 CP-4d): an `.rx` module imported with no query is the program's entry to JavaScript |
| 18 | `({story.domain})` showed `(undefined)` where the original showed `()` | `{e}` shows nothing for `undefined`, `null` and a boolean, as JSX does (11 `show`, S-surface-21) |
| 13 | `+location.query.page` refused | unary `+`, and the rest of JavaScript's operators and number literals (07 §3, §3b, S-surface-20) |
| 31 | JSX as an expression: `PARSE` with no hint | `MARKUP_AS_EXPRESSION`, naming `{if}`, `{for}`, `{view}` and a component given by name |
| 5 | text at a control body's top level: `PARSE` | `TEXT_AT_TOP`, naming the fragment `<>by <a/></>` and `{"by "}` |
| 34 | `onSettled(() => { w := 1 })` standing alone: `PARSE` | `CALL_AT_TOP`, naming `effect`, an equation and a handler |
| 10 | `type = …`: a message about writing a source | `TYPE_AS_NAME`: `type` begins a type declaration; call the value something else |
| 11 | a `.d.rx`'s `import { StoryTypes } from "./types.ts"` dropped in silence, then 8 errors at `1:1` | refused at the import, naming `export type StoryTypes = import("./types.ts").StoryTypes` (09 MO-14a, S-module-53) |
| 1 | `npm i -D @rx-types/solid-js` (the guide): 404 | the guide and the package's README say it is not on npm and how to install it from the repository |
| 3 | `rx from "@reactivescript/compiler/vite"` read as a named import | the guide writes `import rx from …` (its default export) |
| 19 | every member read compiled as `?.`, and the interpreter's `undefined` for a field of `null`: a user the types called non-null showed `User : undefined` | `.` is JavaScript's, a field of nothing fails into the nearest `errored`; `?.` is written (07 §3, S-surface-22; no scenario read through `null` with `.`) |
| 23 | `$$route: undefined` dropped a page's `export route = { preload }` in silence | the guide says so, and gives `$$route: { src: …?rx-page, pick: ["route"] }` with its cost |

## Declined, with the reason

- **14, 33 — `Number`, `Math` are `UNBOUND`.** The language has no globals (10 SV-7a: "the only way out of the language
  is an import"); the message names the way. With unary `+` read (07 §3), number parsing needs no module; `Math.round`
  still does. `std/` holds the modules a program would import, and is not published.
- **35 — `<Show when={ok}><p>yes</p></Show>` refused (`VIEW_FN_EXPECTED`).** `.rx` writes `{if ok { … }}`; a library
  component's children are what its declaration says. Not changed here.

## Written up: the user's call

- **8 — the router's hooks are `IO_IN_REACTIVE` until a declaration is edited by hand.** `rx-declare` writes only words
  proven from the code by a general rule (ruled 2026-11-24: none off a name or a list of libraries), and `useParams`
  reads the router's context, which no rule proves `pure`. Two ways, neither taken: a shared declaration of
  `@solidjs/router` in `declarations/`, as Solid's own is (hand-written words, held by `rx-verify` probes, and counted
  as `bench/needed.txt` counts a person's words), or a rule of `compiler/words` that proves a context read `pure`. The
  first is a package's declaration, which the scope rule allows (ecosystem access); the second changes what a
  generated declaration may say. Either is a decision about what the repository ships.
- **22 — a `.rx` server fn behind the router's `query`.** 12 SF-1d already makes a server fn an expression for
  whatever wraps it (`stories = query(server fn (kind: string) { … }, "stories")`, `query` imported `pure`), which is
  what the port needed; it was not tried in the port, and it was not built and run here (UNMEASURED: whether the
  router's cache then answers Back from the cache, entry 20). What `ENTRY_NAMED_IMPORT` now says points to the
  JavaScript module instead, which is what the port ended up with. Which one the guide teaches is the user's to say,
  after the SF-1d form is run in the app.
- **23 (the bundle) — `?pick=route`.** SolidStart splits a route's record from its page; an `.rx` page's record is the
  module's own export, so the page comes with it (+2.5 kB in the port's entry). A route-only module of an `.rx` page is
  a compiler feature (11 CP-4d), not a fix.
- **26 — the dev server adds a route to `host.d.rx` and never takes one out.** `rx-tsc` then says `HOST_VIEW_STALE`
  with the command; making the dev server write the file on a deletion is a tooling change not made here.
- **27, 28 — `rx-verify`'s output, `rxc --help`.** Not changed.

## The user's calls, carried out (2026-11-29)

The four entries written up above were decided, and each was built, run on the port (dd8e8837's app, copied, on this
tree) and kept in a test that fails without it.

- **8 — the router's hooks.** A rule of `compiler/words`, general and from the code: a context read that answers nothing
  where there is no owner (a `try` around `useContext` whose `catch` answers `undefined`) passes `||` and `??` on to what
  follows, so a hook that falls back to a context read that throws is `instantiates` (DESIGN.md, 09 MO-8v). The word is
  `instantiates`, not `pure`: Solid's context read throws with no owner, so a hook called in a handler fails, which
  `pure` would accept. `useParams` was the router's one hook left io (`useLocation`, `useNavigate` were proven already);
  `rx-verify` runs all three with no owner and Solid throws (held). The port type-checks with the router's draft as
  `rx-declare` writes it, and with the generated one (`node_modules/.rx-types`, draft format 18): before, 3
  `IO_IN_REACTIVE`. Its hand-written words: 11 → 5 (`queries.d.rx`'s 3 `pure` and `import pure` are the data layer's
  and go with entry 22; the render-prop `children` type stays). Given up with them: a router hook above the router is no
  longer `CONTEXT_NOT_FOUND` without a hand-written `uses(router)` and `provides(router)`; the benchmark keeps its own.
- **22 — `query(server fn …)`.** Run: two compiler bugs stood in the way, both fixed in both implementations (an
  exported wrapped server fn was called as an accessor by its importer, with no arguments, S-sf-3; the wire check read
  a type that holds itself without end, TS2615 on the port's comment tree, S-types-1). With `api.rx` holding
  `export getStories = query(server fn (kind: StoryTypes, page: number) { … }, "stories")` and no TypeScript data
  layer: `rx-tsc` 0 errors, `vite build`, and Back from a user to a story asks nothing, in production and under the dev
  server (the plain server fns asked `getStory` twice). The guide teaches it; `ENTRY_NAMED_IMPORT` points to it.
- **26 — the dev server and a deleted route.** The front end's `hotUpdate` writes the host declaration again when an
  `.rx` file is deleted (or renamed). In the port: About still in `host.d.rx` 16 s after its file was deleted before,
  gone after.
- **23 — `?pick=route`.** A route-only module of an `.rx` page (11 CP-4d). The port's client entry chunk, same tree:
  18.85 kB with the whole page (gzip 6.77), 13.63 kB with the record alone (5.29), 12.55 kB with no record (5.03).

UNMEASURED: the port's 18-step comparison against the original (`compare.mjs`) was not run again on this tree; what was
run is the build, the served home page (30 stories), a story, a user and Back, in production and under the dev server.

## Not measured

The editor (the language server) was not started, as in the port: it analyses a page alone and so shows nothing of
what the host's view refuses (entry 25's other half). HMR keeping state was not measured.
