# Tracker: an issue tracker in ReactiveScript, on the ported libraries

An original application, written to use ReactiveScript the way a team would: three RX packages consumed through
their installed interfaces, a real HTTP backend, routing, forms, sessions and permissions, optimistic writes, live
updates, SSR and hydration, and four of the ports (TanStack Router, TanStack Query, Formisch, Solid Primitives)
used together. It exists to find what RX gets wrong in such an app; what it found is listed below.

## Layout

| Path | What |
|---|---|
| `server/backend.mjs` | the backend: a Node HTTP server over in-memory data. Cookie sessions (`alice` admin, `bob` member of core and viewer of web, `carol` viewer of core), projects, issues (search, status filter, pages of 5, create, patch, move), server-sent events after each write (members only; sign-out ends the session and its streams), optimistic concurrency on a save (`version`, 409 `Conflict`), ids checked as positive safe integers, move destinations checked (422), and test controls (hold/release replies, a request log kept only under test, writes as another user, session/stream counts, stream attempts) |
| `server/serve.mjs` | runs the app for a person: `node server/serve.mjs [port]` |
| `packages/domain` (`@tracker/domain`) | `.` (RX): the rules (`canWrite`, `roleIn`, `nextStatus`, `moved`, …). `./api` (a declared JavaScript subpath, MO-10c): the API client, its types and its error classes (`Unauthorized`, `Forbidden`, `NotFound`, `Invalid`, `Conflict`, `ServerError`); on the server it calls the rendering request's origin with that request's cookie |
| `packages/ui` (`@tracker/ui`) | presentational components: `StatusBadge`, `Pager`, `FilterBar`, `Notice` |
| `packages/features` (`@tracker/features`) | the pages: `Shell` (layout, the user's projects, sign-out; an outlet wrapper, MO-11p), `Home`, `Login` (Formisch), `Board` (the issue list), `IssuePage` (rename with Formisch, status), `Missing` |
| `app/` | the app: the route tree (router port) under Query's provider; `history.js` (the request's URL on the server, the page's in the browser), `client.js` (a Query client per mount) |
| `build.mjs` | builds the three packages in order with the compiler's library build |
| `test.mjs` | the end-to-end test |

The board (`/projects/$project?q&status&page`):
- reads the URL's search through the router (`useSearch`). The search box writes it after a pause (Primitives
  `debounce`), the filter and pager at once. The page is an RX question, `page = await fetchIssues(project, q, status,
  pageNo)`, so a stale reply never shows (latest wins).
- a writer changes a status by clicking its badge. That is an action with a path guess on the keyed list, shown at once
  and undone with a message if the server declines.
- reorders by dragging a row onto another (HTML drag events) or with Alt+ArrowUp/Down on the cursor's row (Primitives
  `createShortcut`; `j`/`k` move the cursor, Enter opens it). Each is an action with a function guess (`moved`).
- adds an issue through a Formisch form. A placeholder with a client-made id is guessed into the list (inert until the
  server answers), then the page is re-asked.
- re-asks the page when another user's write arrives (Primitives `createSSE` on the backend's event stream, in a `Live`
  component mounted only for a user with a role in the project: an anonymous visitor or an outsider never asks).
- is remounted per project (the route's `remountDeps`): the cursor, the new-issue draft, the messages and the guesses
  belong to one project. The search box is `source draft = q`: it follows the URL (back/forward), typing in between. A
  create that ends clears the form only if it still holds what was submitted. Enter opens only a row the page shows.
- a viewer gets disabled badges, no dragging and no form. The backend refuses their writes regardless.

The issue page (`/issues/$id`) is remounted per id (`remountDeps`; without a router, `<IssuePage key={id} />`
does the same, see guide/language.md, *State per identity*), so the rename form, its seed, the save count and
the messages belong to one issue. A rename sends the issue's id and version taken when it starts: a save still out
when the page moves to another issue changes only its own, and a save against a version the issue has moved past is
refused (409 `Conflict`), shown, and the page re-asks the issue. A route id that is not a positive safe integer is
`no such issue`, asked of nobody.

The signed-in user is a Query (`useQuery(meQuery())` in each page that needs it: one cache entry). Sign-in and sign-out
write that cache entry and navigate.

## Commands

```sh
# once: build the ports this app installs
(cd ../tanstack-solid-router && node build.mjs) && (cd ../tanstack-solid-query && npm run build)
(cd ../formisch && npm run build) && (cd ../solid-primitives && npm run build)
node build.mjs          # the three packages
node test.mjs           # the end-to-end test (Chromium)
node server/serve.mjs   # use it: http://127.0.0.1:3000/login
```

## What the test checks (`test.mjs`)

The packages and ports are installed as an app installs them (dist and package.json copied into `node_modules`). The
app is compiled for the DOM and SSR, and the shared check (`ports/hydration-check.mjs`) renders `/projects/core` for
alice with her session cookie. It then hydrates it in Chromium and mounts it fresh, in development and production
builds. Checked: markers adopted and live, nothing reported, clean disposal and remount. Then the probes, with the
backend holding replies to force the interleavings:

- the first values. Hydrating asks the backend nothing; a fresh mount asks `/api/me` and the issues once each.
- pages and filters in the URL.
- a search whose stale reply (`q=ex`) is released after the newer one (`q=exp`) has shown: it is dropped.
- a status change shown while its write is held, then kept; a second one declined by the server (500), undone, with
  the message.
- a drag reorder shown while held, then accepted, and the old message cleared. A keyboard reorder; the server's order
  is checked.
- another user's rename arriving as an event.
- a create refused by the form (empty title), then a placeholder (not linked) while held, then the server's row, the
  total and a reset form.
- the issue page by Enter: a rename shown while held, then saved; an empty title refused; the board shows the rename.
  A missing issue shows the server's message.
- sign-out, a refused sign-in (form, then server), sign-in back to the board.
- identity and scope (2026-12-14): back/forward after a search sets the search box to the URL's `q`; typing B while
  create A is held keeps B when A lands; a cursor and an unsaved draft on core do not reach web (Enter there stays
  put), and core's draft is gone on the next visit; the live stream follows the project; a rename of #1 held while
  history moves to #2: #2's form shows #2's title, the save lands on #1 only, #2's count stays 0, a save of #2 saves #2,
  and back on #1 its form shows the saved title; another user's rename then a save is refused (409) and the page
  shows theirs; ids `0`, `01`, `1.5`, `-1`, `2^53+1` are `no such issue` with no request; after sign-out no stream is
  open, and no stream was refused during the run.

Server renders for a viewer (no write controls), for a project the user is not in (the server's `Forbidden`
message, sent as its class), and for an anonymous visitor (sign-in link, `sign in first`). An outsider (carol on web) and an anonymous visitor,
hydrated and fresh in both builds: the board's failure and no event stream asked (the backend records each attempt).

The backend alone (HTTP): the role matrix for read, create, patch and move (admin, member, viewer, outsider,
anonymous); ids in paths (`0`, `01`, `-1`, `1.5`, `1e3`, `2^53+1`, `abc`, empty: 404 for GET, PATCH and move) and
bodies (proposed ids `0`, `-1`, `1.5`, `"7"`, `2^53`, `1e300`: 422; a taken id gets a new one); move destinations
(missing, another project's, itself, a string, `0`, negative, fractional: 422 and the order unchanged); a save
against an old version (409, unchanged); sign-in/sign-out session counts, a member's stream ended by sign-out,
refused streams not kept, the signed-out cookie 401; no request log on a backend started without `test`.

Rejected variants: a page outside the router's provider (`CONTEXT_NOT_FOUND`), the app's own root route component
reading the session with no boundary (`UNHANDLED_FAILURE`), signing out while rendering (`IO_IN_REACTIVE`).

The identity checks remove the routes' `remountDeps` in development and production, hydrated and fresh.
The unkeyed app must carry core's draft into web and #1's edit into #2's form. The keyed variant must
reset both drafts and restore the correct values on back navigation, with `key` on the page component and with the one-row `for` it
stands for. The probes' other new checks were each confirmed once by reverting their fix
(the search draft seed, the create reset guard, the rename's version, the stream's membership gate): every revert
failed its probe in all four mounts.

Negative control: a one-sided allocation in the app's root is caught when hydrating, in both builds; fresh mounts
pass.

## What it found

Fixed (each with tests):
1. **RX (both emitters, runtime): a declared JS error class the program does not name was redacted on the server**
   (spec/10 SV-5a). `board.rx` awaits `fetchIssues`, whose declaration rejects with `Forbidden`, but never imports
   `Forbidden`. The compiler registered only named classes, so the server sent Solid's `Internal Server Error` and a
   fresh client showed `you are not in web`. Every class a declaration declares is now registered. Tests: crate
   `every_declared_error_class_is_registered_named_or_not`, the same ref unit, `runtime/test.mjs`, this test's
   outsider render.
2. **Primitives port: `createSSE` made two owners in the browser only** (the channel's derived read and the URL's
   tracked effect). Every later hydration key missed, so the board below it was re-created, not adopted. The server
   now makes the same owners (`sse-platform.js`). Test: `solid-primitives/test/sse-hydration.mjs`, with the old
   platform as its control. The generated sweep leaves `createSSE` out (it opens an EventSource).
3. **Primitives port: public callbacks had no `handler` word** (`createKeyDown`, `createShortcut`, `debounce`,
   `throttle`, `scheduleIdle`, `createSSE`'s `onOpen`/`onMessage`/`onError`). So `createShortcut(["J"], () => { cursor
   := … })` in a component was refused (a statement closure in reactive scope), though the callback runs from an
   event. The words are proven by the compiler (G4: a body that called the callback in a computation would be
   refused).
4. **Shared check: `headers` for the server render** (a session cookie), and `allow` for the browser's own
   "Failed to load resource" lines on error statuses the probes ask for.

Fixed after the independent review (2026-12-14), app and backend only (each with probes above):
- **Identity.** The issue page and the board were reused across ids and projects (same route, new params): #2's rename
  form kept #1's title (seeded with `peek`), a held save then counted on #2, and core's cursor and draft reached web
  (Enter on web opened a core issue). Both routes now remount per params (`remountDeps`), a rename carries its id and
  version, and a stale version is a 409.
- **Search box after back/forward** was seeded once (`source draft := peek(q)`); it is now `source draft = q` (ST-5).
- **A create's end reset typing that started while it was out**; the reset is now kept to a form still holding the
  submitted title.
- **Live streams for non-members.** The board opened `/api/events` for anyone, so an anonymous visitor or an outsider
  asked for a 403 stream on every mount (and EventSource retries). It is now mounted only for a user with a role.
- **Backend:** the request log grew without bound outside tests (now test-only); sign-out left the session and its
  streams alive (now both end); ids were `Number(…)`-parsed (`1.5`, `01`, `1e3`, huge values passed); a move to a
  missing or another project's issue silently went last (now 422).

### State per identity

The tracker uses the router's `remountDeps` to start a fresh board or issue page when its route parameter changes.
The permanent comparison in `test.mjs` also checks the same behavior using only RX: `key` on the page component, and the
one-row `for` it stands for (spec/03 RG-2e).

```rx
component IssuePerId() {
  params = useParams({ from: "/issues/$id" })
  <IssuePage key={params.id} />
}
```

The page keeps its local state while the ID stays the same. Changing the ID disposes its effects and
optimistic guesses and creates a new page with fresh initial values. An action already in progress can still
finish a network write or change shared state, so a save must capture its target before awaiting.
See [State per identity](../../guide/language.md#state-per-identity) and [S-region-18](../../scenarios/S-region-18.md).

Fixed after Phase 3 (2026-12-14):
- **Query's client context.** Its hooks now declare `uses(client unless queryClient)` (spec/09
  MO-12e), so a page outside `QueryClientProvider` that passes no client is refused (`CONTEXT_NOT_FOUND`, a rejected
  variant in `test.mjs`), and one that passes its own client compiles (an accepted variant).
- **`await navigate(…)` in an action** (router port gap R-h). `Shell.signOut` awaits `navigate` again.
  `navigate`'s promise settles when the new matches commit; the action held `me` as null, whose branch mounts
  `<Link to="/login">`, and that read joined the navigation to the action's transition, so each waited for the other.
  The router port marks the promise (`Symbol.for("rx.settlesAtCommit")`), and the runtime makes an action's `await` of
  it a commit point (spec/06 AC-1m). With the mark taken out of the built router, the sign-out probe stalls at `/login`
  in all four builds (the control); with it, all checks pass.

Open:
- RX has no `new` expression in this checkout, so `app/client.js` constructs the Query client.
