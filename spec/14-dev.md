# 14 — Development builds: keys and hot replacement

**Status: taken by default 2026-11-28 — veto here.** What a development
build adds to the program a production build makes, and why. It answers
solidjs/reactivescript#99 ("Give dev builds stable declaration keys") and
#100 ("Add the ReactiveScript map and dev hot replacement"), both by
devagrawal09, without waiting for them: their ideas are weighed one by one
below (DEV-6), and those taken are re-implemented on this branch's design —
its emitters, its two runtimes, its server functions and its typed
boundaries — rather than merged. Rules of #98 this branch declined (the
`as` assertion, `./api` beside a real file, the harness's
`MISSING_TEST_API`, `DEAD_TYPED_BOUNDARY` in the model; see the #98
comparison) are not taken in through #99 or #100 either.

The problem it solves for a `.rx` developer. Under `vite dev`, until this
chapter, an edit of any `.rx` file of a program reloaded the page: the
entry's module accepted no update, so Vite went up to the JavaScript that
mounts it, which accepts none either. Every save lost what the page held —
the text typed in a form, the step of a wizard, the row opened in a list,
the answers of every question asked so far — and asked every question
again. Solid's own refresh pass does not help: it keeps a component's
identity across an edit, not the state the component declared, and a
compiled `.rx` entry has no top-level component for it to wrap. Of the
remaining weaknesses of the language (its developer experience, 2026-11)
this is the one met on every save.

---

## DEV-1 — What a development build is

- **DEV-1a (the switch).** A development build is the client build of a
  program under a dev server: the Vite front end asks for one where
  Solid's plugin compiles for `dev` and the target is the browser's (`dom`,
  `universal`). `rxc app --dev [--root dir]`, `rxc compile --dev`, the
  Node-API `app(…, devRoot)` and `rxc lower`'s `dev` field ask for it
  explicitly; `ref/compile/emit.ts` takes `{ dev: root }`. The server's
  build is never a development build: what the server renders is the
  production lowering, also under the dev server (DEV-4).
- **DEV-1b (what changes).** Three things in the compiled code: each
  source's creating call runs under its key (DEV-2) —
  `__rt.key("<key>", "<shape>", () => __rt.source(…))`, the same for
  `__rt.question(…)`; each element of an `.rx` component is made through
  its site (DEV-8a), `const S$3 = __rt.site("<site>", V$Counter)` declared
  by the block whose view holds it and `<S$3 …/>` in place of
  `<V$Counter …/>`; and each `for` row's function begins with
  `__rt.row(item)` (DEV-8b). Nothing else is emitted differently; no owner
  is added and no prop changed, so the hydration ids are the production
  build's (DEV-4). The production lowering is byte for byte what it was:
  without the flag no key or site is computed.
- **DEV-1c (both runtimes).** `key(k, shape, f)` is `f()` on the server
  (`rt-server.ts`) and in the scenario runtime (`rt.ts`), and in the
  browser's against Solid's production build (no `DEV`). In the browser's
  development build it records the declaration being created (DEV-3).

## DEV-2 — Keys

- **DEV-2a (the key).** `<module>|<scope>|<name>[#n]`: the module's path
  relative to the project root (Vite's `root`; the cwd for `rxc`; with an
  empty root, the path as the loader has it), POSIX; the name of the
  component or `fn` the declaration is written in (empty at module level);
  the declared name; and `#n` on the (n+1)th declaration of that name in
  that scope, counted in source order (two `if` branches may declare one
  name). Regions inside a component (a branch, a row, a boundary) are not
  part of the key: a key names a declaration, not an instance.
- **DEV-2b (the shape).** Beside the key, the declaration's *shape*: eight
  hex digits of FNV-1a over the declaration's AST as JSON (the AST the two
  parsers already give alike, CP-7), every `line` dropped and object keys
  sorted, numbers written as JavaScript writes them. A change of the
  declaration itself — its initializer, its type, `:=` for `=`, a `key` —
  changes the shape; a change anywhere else (another declaration, the
  view, a handler, a comment, a blank line, the declaration's place in
  the file) does not.
- **DEV-2c (stable across rebuilds).** A key and a shape are functions of
  the module's path and the declaration's own text; compiling twice, or
  after an edit elsewhere, gives the same pair. `compiler/test/dev.mjs`
  holds it on the Node-API build; `ref/crate.ts --lower --dev` holds the
  two emitters to the same keys and shapes on every program.
- **DEV-2d (computed from the AST, not the model).** `compiler/src/devkeys.rs`
  and `ref/compile/devkeys.ts` walk the module (its declarations, each
  component's and `fn`'s, and the declarations of every region of a view,
  in source order). The resolved model (CP-6) does not carry them: nothing
  reads them there yet (DEV-6, the map).

## DEV-3 — Hot replacement

- **DEV-3a (the boundary).** Under the dev server the program's entry
  accepts its own updates: the front end renames the compiled
  `export default function main(` to `function main(` and appends
  `export default hot(main, import.meta.hot)` and
  `import.meta.hot.accept()`, from the runtime's `hot` export. An edit of
  any module of the program — the entry, or a dependency imported
  `?rx-dep` — reaches that boundary, and the page is not reloaded. `hot`
  returns one function for every version of the module (it lives in
  `import.meta.hot.data`), so the JavaScript that mounted the first keeps
  mounting the latest. What it mounts is the program under a memo of
  Solid's created `transparent` (it takes no hydration id of its own,
  DEV-4) that reads which version is current.
- **DEV-3b (a replacement re-runs the program).** When a new version
  arrives, every app the program is mounted in is told to begin; the memo
  is given the new `main` and flushed, which disposes the old program —
  its owners, effects and module instances — and runs the new one; then
  the apps end. The app's module instances made inside the program
  (`__rt.module`) are dropped at the beginning, so every module of the
  program is instantiated again from its current code; a module a
  JavaScript host roots itself (MO-13h, `components`, `library`) is not
  the program's and is kept.
- **DEV-3c (what is carried).** At the beginning each app reads every live
  source created under a key: its value (a store's as a plain copy,
  Solid's `snapshot`) with its key and shape. While the new program runs,
  a source created under the same key *and the same shape* starts from
  that value instead of its initializer:
  - a writable source (`source x := e`, atomic or structured, with or
    without a guess over it) is seeded with the value;
  - an atomic question (`source x = e`, ST-5) asks again — its code may
    have changed what it asks — and shows the carried answer while it
    does, as `firstPaint` would (R-7): the page keeps its text instead of
    falling back to a `loading` boundary on every save;
  - a structured question, an equation, a draft, a projection, a context's
    value and an effect are not carried: they are derived, and the new
    program derives them again from what was carried.

  What is carried is carried per instance (DEV-8): by key, and by the
  instance's place in the program.
- **DEV-3d (what is reset, and said so).** A source whose shape changed
  starts from its new initializer: the edit was of that state's own
  declaration, and showing the old value would hide it. Two live instances
  of a key at one place (DEV-8c: nothing in their paths tells them apart)
  are reset too — pairing them by creation order would hand one row's
  state to another after the list was reordered — and a reset is visible
  where a wrong pairing is not. A question whose answer had not landed,
  or had failed, has nothing to carry. A source of a key that no longer
  exists is dropped. A renamed or moved declaration is a new key, and
  starts fresh. Each replacement says on the console, once, which keys it
  reset and why (`[rx] hot update: kept 4 sources; reset src/App.rx|App|draft
  (its declaration changed)`); a key with more than one live instance is
  named with the instance's path (`… reset src/App.rx|Counter|n at
  src/App.rx||App:1f0c33a2 > src/App.rx|App|Counter:9b1e07d4 (…)`).
- **DEV-3e (the window).** A carried value is taken by the first creation
  under its key during the replacement's flush. A source created later —
  under a `loading` boundary whose content mounts after an answer, a
  branch opened afterwards — starts fresh: the carry ends when the
  replacement's flush does.
- **DEV-3f (failures).** A program that does not compile throws in the
  front end, and Vite shows its overlay; the page keeps the version it
  has. A replacement that throws while it runs (the new program fails as
  it mounts) is undone by a full reload (`import.meta.hot.invalidate()`):
  the page is never left half replaced.
- **DEV-3g (what is not replaced in place).** A module imported `?rx-lib`
  or `?rx-page` by a JavaScript host (CP-4d), and the JavaScript that
  hosts it, keep Vite's behaviour (their importer's boundary, else a
  reload). A `.d.rx` edit re-checks the program (MO-8k) and replaces it
  as a module's edit does.

## DEV-8 — Per instance (2026-11-29)

DEV-3 carried a key's value only when the key had one live instance: two
`<Counter />`s, or a source in a `for` row, were reset on every save. Here
an instance has a place in the program that survives a re-run, and each
live instance of a source is carried by its key *and* its place.

- **DEV-8a (sites).** Each element of an `.rx` component has a *site*:
  `<module>|<scope>|<Tag>:<attrs>[#n]` — the module as in a key (DEV-2a);
  the component or `fn` whose view holds it (empty for the module's own
  view, `<App />`); the tag as written; eight hex digits of DEV-2b's hash
  over the element's attributes, its children left out; and `#n` on the
  (n+1)th element of that tag and those attributes in that scope, in source
  order. The attributes are in it so that an element inserted before
  others of its tag, with other attributes, moves none of their sites —
  numbering by tag alone would hand each following instance the state of
  the one before it. `compiler/src/devkeys.rs` and `ref/compile/devkeys.ts`
  compute it in the walk that computes keys; `ref/crate.ts --lower --dev`
  holds the two to the same sites. The element is made through
  `__rt.site(site, V$X)`: one function per component and site, which marks
  the owner Solid's development build gives each component (its
  `createComponent` runs the component in a root of its own) with the
  site, through a context (`setContext` on that owner adds no owner and
  takes no hydration id, DEV-4), and calls the component with the props it
  was given. A JS component (MO-11) and a member tag (`<Dialog.Root>`) are
  not sited: they declare no source, and an `.rx` component they render is
  sited by its own element.
- **DEV-8b (rows).** Each `for` row's function begins with
  `__rt.row(item)`, which marks the row's owner (`For` makes one per row)
  with its item.
- **DEV-8c (an instance's path).** An instance's path is the sites and
  rows from the program down to the owner its source is created under; a
  source is carried by (key, path). A row is known by its *item's value* —
  its canonical JSON, keys sorted, a store's as its snapshot — so the row
  of the same item is found wherever the new code puts it (a sort changed,
  the list reversed, a filter added before it), and is never paired by
  position. Two live instances at one place — rows of equal items, a site
  a JS host or a `view` callback renders more than once, a `fn` that
  declares called twice in one component — are reset and said (DEV-3d):
  nothing tells them apart. A row whose item has no value (a function, a
  class instance other than `Date`, a cycle) is reset and said.
- **DEV-8d (what is carried, what is derived again).** Per instance,
  exactly what DEV-3c carries: a writable source's value; an atomic
  question's answer, shown while it asks again (its code may have changed
  what it asks; showing the old answer meanwhile keeps the page from
  falling back to `loading` on every save). Never carried, derived again
  by the new code from what was carried: equations, structured questions
  (their answer is a store the new code's question reconciles into; it
  asks again plainly), drafts, projections and a context's value. Effects:
  the old program's owners are disposed, so every cleanup runs once, and
  the new program's effects run as they do at a mount (EF-4: `effect ()`
  runs again) — an effect is what the program does about its state, not
  state.
- **DEV-8e (instances that come and go; a parent that re-renders).** A
  path that is gone is dropped and not reported, as a key that is gone
  (DEV-3d). A new path starts fresh: an element at a new site, a row of a
  new item, a row whose item the new code shows differently (another
  value is another row). A component in Solid runs once; within one
  version an instance lives as long as its region, and a region made again
  (a branch closed and opened, a row whose item was replaced by a new
  object under `For`'s identity keying) is a new instance by the language's
  own rules, before any save. Across a replacement every instance is made
  again and paired by path: a child keeps its state when its parent's code
  is edited, as long as its own site is unchanged — the edit of an element's
  attributes is the edit of its site, and its instance and those inside it
  start fresh.
- **DEV-8f (what still resets).** Rows of a JS component's render prop
  (`view (x) { … }`, made by the library's own loop: not marked); an `.rx`
  component a JavaScript host renders (`?rx-lib`, DEV-3g); identical
  elements at one site, one inserted before the others (the same tag and
  attributes, so `#n` shifts: the instances after it take the state of the
  ones before them — the one case of a wrong pairing, as a key's `#n` has,
  DEV-2a, and it is not detected). The first two are said on the console
  when they reset.

## DEV-4 — Hydration under a development build

- **DEV-4a (the rule).** A development client hydrates the production
  server's output. Under the dev server the server renders the production
  lowering (DEV-1a), and the browser hydrates it with keys and the hot
  boundary. Nothing either adds may take a hydration id: `key` creates no
  owner, and the boundary's memo is `transparent`. #99 needed two
  exceptions for its own additions (an ownerless root for its boundary
  tracing, no observation memos while hydrating); this design adds no
  owner, so it needs none.
- **DEV-4b (run).** `RX_DEV=1 npm run ssr` serves every scenario from the
  production lowering and hydrates it with the development lowering under
  the hot boundary; every table must pass as it does without it, with
  Solid's development build reporting any key miss. `RX_DEV=1 npm run
  compiled` runs every scenario's frames on the development lowering.

## DEV-5 — Cost

- **DEV-5a (production output).** Unchanged: a production build computes
  no key and emits no `key` call; the bench and `ref/crate.ts --lower`
  compare it as before.
- **DEV-5b (the runtime package).** `key`, `site` and `row`, and in the
  browser's runtime a few lines in `source`, `question` and `module`, each
  behind Solid's `DEV` (against Solid's production build `site` hands the
  component back and `row` does nothing); `hot` is its own export,
  imported only by the dev server's entry, so a production bundle
  tree-shakes it away. An instance's path, and a row's item's value, are
  computed only while a replacement runs.

## DEV-6 — The ideas of #99 and #100, weighed

Ranked by value to a `.rx` developer against cost. *Take*: as proposed.
*Adapt*: the idea, on this branch's design. *Defer*: worth doing, after
what it depends on. *Reject*: not on this design, with the reason.

| # | Idea (PR) | Problem it solves | Verdict | Reason |
| --- | --- | --- | --- | --- |
| 1 | Keyed hot replacement planned by the compiler (#100) | every save reloads the page and loses its state | **Adapt** (DEV-3) | The core. #100 diffs two graphs with a planner that reads declaration text with regular expressions (brace counting, a rename found by blanking the name) and keeps unchanged modules alive across the swap. Here the shape is the AST's hash, the whole program re-runs, and only sources carry: fewer moving parts, nothing kept alive that its new code would not make |
| 2 | Stable keys for dev declarations, rooted at the project path (#99) | a declaration has no identity across builds to carry state by | **Adapt** (DEV-2) | Same format. Computed from the AST in both emitters, keyed on sources only (what carries), with the shape beside it; not in the model |
| 3 | An edited standing question keeps its answer as its loading value (#100) | each save flashes every `loading` fallback and asks every question again with nothing on screen | **Adapt** (DEV-3c) | Atomic questions; structured ones re-ask plainly |
| 4 | A dev client hydrates non-dev server output (#99) | the dev server's server render is the production lowering; a dev-only owner would shift every hydration id | **Take** as a rule (DEV-4), with a runner mode | No exception needed: nothing added takes an id |
| 5 | Node-API `app(…, dev, root)` (#99) | the front end must ask for a dev build | **Adapt** (DEV-1a) | A trailing `devRoot` argument after this branch's own; `rxc app/compile --dev [--root]`, `rxc lower`'s `dev` |
| 6 | Wait for server-function frames in the SSR runner (#99) | a row driven before the previous row's request has landed reads a stale frame | **Take** | Harness robustness: the next row waits (bounded) for the flight a server function's request registers |
| 7 | Repeated instances paired in mount order at a stable render site (#100) | per-row state in lists resets | **Adapt** (DEV-8) | Mount order pairs the wrong rows after a reorder; #100 bounds it with render-site and owner-path heuristics over Solid's observe build. Here an instance is its place: the compiler names each element's site, a row is known by its item's value, and what nothing tells apart is reset and said (DEV-3d) |
| 8 | Rename / `#n` shift / scope move detected as a move (#100) | renaming a source resets it | **Reject** | Text heuristics; a wrong carry is worse than a reset |
| 9 | Unchanged dependency modules keep their live owners (#100) | module-level effects and questions re-run on every save | **Reject** | Their owners are the old program's, under the memo that is disposed; keeping them needs persistent module roots and changes owner order. Re-running is what a remount does; questions keep their answers on screen (3) |
| 10 | Deferred carry for mounts under a pending `loading`, bounded wait, input listeners (#100) | state under a boundary still loading at the save resets | **Reject** (DEV-3e) | Polling and global listeners for an edge; the carry window is the replacement's flush |
| 11 | Runtime naming of Solid nodes (`rx:<key>`) (#99) | Solid's tools show anonymous nodes | **Defer** | Only Solid's observe build reads a node's name today; on top of `key` it is one option per creating call |
| 12 | `key`, view `outline` in the resolved model (#99) | the map draws the program from the model | **Defer** with the map (14) | CP-6e: nothing outside the crate reads the model; adding fields both models must keep in parity is cost without a reader |
| 13 | `deadTyped` in the model (#99) | a typed boundary that can never catch | **Reject** here | A #98 rule (DEAD_TYPED_BOUNDARY), weighed in the #98 comparison, not taken through #99 |
| 14 | `@reactivescript/map`: static program view, live view of changes, layout and diffing (#100) | seeing a program's graph and what an action changed | **Defer** (next steps) | 22k lines with its own app, host and protocol. A static view can come from `rxc model` today; the live view needs 15 |
| 15 | Attribution of writes, action runs and boundary states; `DevLoading`/`DevErrored`, `traceCallback`, `observeRef`, `__RX_TRACE__` (#99) | the map's live view: what caused a change | **Reject** for now | No consumer without the map. It changes the dev output's shape (every handler wrapped, boundaries replaced) and needed two hydration exceptions; on Solid's own attribution API when that settles |
| 16 | Read-only MCP queries (#100) | an agent asks the program questions | **Defer** | `rxc check --json`, `rxc model` and the language server already answer an agent; an MCP server is a thin wrapper over them, worth it with the map's queries |
| 17 | Travel (#100) | step the page back to an earlier state | **Reject** for now | Needs Solid #5089 (`openView`), unmerged; re-running history with I/O and server functions has no honest meaning yet |
| 18 | Map-observed hot replacement with state carry-over through a view (#100) | the map drives and shows the replacement | **Defer** | Needs Solid #5089; this chapter's replacement does not, and a map can observe it later through the runtime's `hot` API |
| 19 | Fake host and conformance suite for the trace protocol (#100) | testing 15 and 17 without a browser | **Reject** with 15 | |
| 20 | Separate development and production runtime exports (#99) | instrumentation in production bundles | **Reject** | The runtime gates on Solid's `DEV` already (MO-10i, ST-4d); `hot` is a separate export (DEV-5b) |
| 21 | No foreign observation memos while hydrating (#99) | 15's `observeRef` took a hydration id | **Not applicable** | No `observeRef` |
| 22 | A comment-only save replaces nothing (#100 `metadataOnly`) | a save that changes no code re-runs the program | **Defer** | Every source carries anyway; the front end can skip an update whose compiled code is unchanged |

## DEV-7 — Next steps (not done)

- **Per instance, further** (DEV-8f): rows of a JS component's render
  prop, an `.rx` component a JavaScript host renders, identical elements
  at one site.
- **Node names** (11), when the map or Solid's tools read them.
- **The map** (12, 14, 16): `rxc model` with keys, then a static view; the
  live view on Solid's attribution and view APIs, which wait on Solid
  #5089 (`openView`). Travel (17) and map-observed replacement (18) wait
  on the same PR. None of them needs a change to what DEV-1 emits.
- **Hosted modules** (DEV-3g): a `?rx-lib` / `?rx-page` module as its own
  boundary, with the same carry.
- **Comment-only saves** (22).

## Run

`compiler/test/dev.mjs` (keys and shapes: stable across rebuilds,
unchanged by edits elsewhere, changed by the declaration's own edit;
sites, an element inserted before others moving none; rows marked;
production output unchanged), `compiler/test/vite-hot.mjs` (a real dev
server and Chromium: state kept across an edit of the view, of a handler
and of a dependency; reset when the declaration changes; no reload; a
broken edit shows the overlay and the next good one replaces; on a second
page, DEV-8: two instances and three rows each keeping its own state, the
rows reordered by the edit, the equation computed again, one effect alive
per instance and the old program's sources gone, an instance added or
inserted before others starting fresh), `runtime/test.mjs` (*hot*: carry,
reset, several instances; per instance: sites, rows reordered, a row whose
item changed, an instance gone or added, two at one place, equal items,
nothing left alive), `compiler/src/devkeys.rs`'s tests,
`ref/crate.ts --lower --dev`, `RX_DEV=1 npm run compiled`,
`RX_DEV=1 npm run ssr`.
