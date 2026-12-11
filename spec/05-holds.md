# 05 — Holds

**Status: OPEN (2026-10-21).** What the screen does with pending readers.
This document restates Solid 2.0's fundamentals (`RULES-FUNDAMENTALS.md`,
F-1…F-12, `solidjs/solid@next`) over the calculus of 02–04. Each H-rule
cites the F-rule it restates and must agree with it; an open question there
(Q-n) is open here. This document does not rule on Solid's open questions.

Aligned 2026-11-06 with solidjs/solid#4695 (Ryan's decisions 1–4, and the
derived rules collapsed: sixteen folded into nine). Solid keeps every D-id
and leaves a stub where a rule folded, so an old citation still resolves;
this spec cites the rule each one folded into: D-2 → D-1, D-11 → D-9,
D-13/D-14/D-21 → D-12, D-15/D-16 → D-17, D-24 → D-23, D-26/D-27/D-28 →
D-25, D-32 → D-33, D-35 → D-34, D-39 → D-41; D-36 and D-37 are retired as
rules (consequences of the glossary's *Guess* and *Lane*). The one change
of behaviour that alignment made was decision 1, "posture is per read"; Solid
never built it and closed its issues as not planned, and on 2026-11-27 the
language took Solid's rule as Solid runs it instead (DV-21, closed): **posture
is the pass's** (R-11, H-6, H-7). A pass that probes anywhere reads ahead with
all of it, so does a pass that reads an equation whose pass read ahead, and
so does a node's next pass after one that probed.

---

## The model: two versions of state

The synchronous core (02 §4) has one state `σ`. Holds add a second:

- **Committed `σ`.** What readers show, what apply blocks and snapshots see.
  Always a whole frame (F-1).
- **In-flight `σ′`.** The state an open hold is moving toward. Writes of a
  held instant live here; async answers land here; equations settle against
  it. Only probes read it (R-9).

Membership is per **change**: every write and every flight belongs to the
instant that made it, and a reader that consumes a held change joins it.
Changes merge when one reader consumes two; a merged group commits as one
frame when no reader is pending on it and no flight it opened is still
awaited by a display. (Revised 2026-10-21 after porting Solid S-2 and S-4:
the first draft had one in-flight version that every later instant joined,
which showed `A 0` where Solid shows `A 1` — S-hold-3.)

---

## H — Rules

- **H-1 (The screen is whole).** [F-1] Every frame is `σ` after a commit: a
  value and everything on screen derived from it changed in the same frame.
  The one exception is declared lag: `deferred x = …` declares that `x`'s
  previous answer is acceptable while the next loads. Its first load holds
  like any; after that its re-asks hold nothing — readers keep the answer
  they show, `pending? x` is `true`, and each landing is its own change
  (S-solid-41). It may lag the screen, never lead it: a re-ask that read a
  held input lands into that hold and shows with its commit (F-7). After
  its first landing a deferred node's readers — including readers created
  later — are never pending: no boundary, armed or re-armed by `on`, shows
  a fallback for them; `pending? x` is the only visible sign. Lag is a
  property of the value: everything derived from a deferred node lags with
  it, and a `deferred` over a pending plain equation parks and lags
  (S-ai-grid, both runners). To get a fresh load *and* a lagging re-ask
  from one fetch, put the `deferred` in a region recreated by the fresh
  input (`for p in [page] { deferred data = await fetchRows(p, sortBy) … }`)
  under `loading on(page)`.

- **H-2 (A change is held by its pending readers).** [F-2] An instant is a
  change. Its writes and the flights it opens belong to it. After settle, the
  change is **held** iff some reader that consumed it is pending (H-4) or a
  flight it opened is still awaited by a display (a served reader, H-3). A
  held change commits nothing: `σ` is unchanged and the screen keeps its
  frame. When nothing holds it, it commits as one frame — its writes and
  landed answers become `σ`, the structure it mounted attaches, its readers
  show — and then the observe phase runs (apply blocks see the committed
  instant). Instant 0 (mount) can be held; the screen shows nothing until it
  commits. `action { … }` keeps one change open across its awaited work
  (AC-1): its body is a holder like a pending reader, and a continuation
  after `await` is the same change (S-solid-8, S-solid-9). A write to a slot
  an open change holds is a second proposal: the writer's instant joins that
  change and reveals with it (Solid D-8; S-solid-34 — the two actions on
  `id` are one hold). A held lane (H-7) keeps its change staged as well: a
  landing the lane is waiting on stays uncommitted (S-solid-33).

- **H-3 (Served, or joined).** [F-2, Solid D-1, D-3, D-4, D-23] A reader
  that **directly** reads a flight still pending — of its own change or of an
  open one — is *served* `σ`'s value for it, and so is a reader of a source
  written by another open change. A served pass publishes its text at once
  (served values are committed; nothing tears): `[pending? x, x]` shows
  `[true, x0]` in the instant that re-asked `x` (S-solid-27). What differs
  is who holds: serving a flight of the reader's *own* change holds that
  change; serving a foreign one holds nothing, but the foreign change — and
  every change in the flight's question — stays open while a display is
  waiting on it. A source written by the reader's own change is read, not
  served: that reader shows at the change's commit (S-solid-4's `1:0`).
  Lane values are never served: pending in a lane is the lane's (H-7). A **control reader** — an `if` condition, a
  `for` list — is a computation, not a display, and is not served either (2026-11-27; Solid's `<Show when>` and
  `<For each>` are memos): it waits with the held value it reads, keeps its branch or its rows, and a write of this
  instant that it reads joins that hold everywhere (S-hold-9: `{if a + t …}` holds `t := 5` while `a` is re-asked,
  where `{a + t}` shows it at once). An **equation** never serves: it computes on
  `σ′`, and a reader that consumes a value derived from `c`'s held writes, or
  a landed answer of `c`, **joins** `c` — its reveal belongs to `c`'s commit
  and `d` merges into `c`'s group. A reader that consumed `d`'s own fresh
  writes shows at `d`'s commit. A new question on a source already in flight
  supersedes the flight (R-4). So two unrelated changes do not wait for each
  other (S-solid-4: `1:0` beside a stale `detailsA`), while a shared
  derivation makes them one (`sum` variant), and nothing derived from a held
  write ever shows ahead (S-solid-2: `Panel 1` beside `Count 0` is
  impossible).

- **H-3a (Membership is the tick's).** [Solid D-4, D-10] An instant `d`
  joins an open change `c` only through a pass that `d`'s own writes
  *triggered* and that consumed `c`'s held value — not through the
  maintenance re-run of a reader that was already held (S-solid-3: the
  unrelated `title` write is not swallowed). An equation whose held pass
  dropped an input keeps the inputs of its committed pass subscribed until
  it commits, so a write to a kept input still triggers it (S-solid-12:
  `count` reaches `selected` though the held pass reads only `fixed`, and
  the pass joins). The view attaches when the mount's own change commits,
  not when any change does (S-solid-11 instant 1).

- **H-4 (Who holds).** [F-3] A reader holds the group it joined iff it is
  pending after its pass, it is still the display (its region is live, it
  will still be a reader after the instant, and it is not behind a
  fallback), no armed boundary catches it (H-5 — the catch takes precedence
  over being served), and it is not a lane reader (H-7). A reader is
  **behind a fallback** when a boundary above it — a `loading` or an
  `errored` region — shows its fallback: that content is not on screen, so
  it holds nothing, and neither does what it was served — a `{…}` reader,
  an attribute, an `if` condition, a `for` collection alike. A reader the
  instant itself removes holds nothing; an effect's compute half, an unread
  equation, a snapshot, or a probe holds nothing. A held reader's pass is
  re-run every instant: it is the display, and serving happens in the pass.

  **A change only content behind a fallback needs reveals at once** (Solid
  F-3, "a boundary on its fallback is the display of everything under it";
  pinned by its test E1, "a write publishes beside a shown error fallback",
  since 2.0.0-rc.23, #4908). The case that matters is the error fallback:
  after a source's question has failed into an `errored` region's fallback,
  a change that makes it ask again — a plain write, an action's writes, an
  input of a `throw` (S-module-1 instant 3: `#2 nobody Z`), through a prop
  or not — commits in its own instant. Every reader of the change that is
  the display shows it, beside the old fallback, with the question in
  flight (`pending?` of the source reads `true` there); the fallback stays
  until an answer replaces the error (H-12, D-41), and the content behind it
  waits there holding nothing. What still holds such a change, exactly:
  - a reader that is the display and pending on it — another question the
    change asks, read in the open or under a boundary not on its fallback.
    The failed question's answer, if it lands first, is staged with that
    hold and reveals with its frame (D-41's mirror: S-solid-42 instants
    6–8, S-fail-2 instants 5–7);
  - the reader of a `catch` answer. A matching rejection is an answer, a
    value like any (R-f-4), not a fallback: its reader is the display, and
    the next question holds it as it holds any reader (S-fail-2's `other`).
    So wherever the `catch` stands — an equation's result, inside an
    expression, a view's reader, an `if` condition — its `await` is settled
    where it is awaited (an effect's input holds nothing either way). A failure a typed `catch` does
    not take passes to the boundary above, and is that boundary's fallback;
  - an armed `loading` above the error fallback (fresh, or re-armed by its
    `on`): it takes the pending content and shows its own fallback with the
    change's frame (H-12, S-hold-6);
  - an action's body, until it returns (AC-1); its writes then reveal as a
    plain write's do.

  Until 2026-11-26 this paragraph was not written, and DV-25 recorded F-3 as
  a divergence (see there): the rule was already H-4's for an `errored`
  region; the interpreter missed it for a control reader, and an inline
  `catch` was lowered onto Solid as an error boundary.

- **H-5 (Armed boundary catches).** [F-4] A `loading` region is **armed**
  until it has shown content, and again after `on`. While armed, pending
  readers under it — and *born-held* readers, whose value derives from a
  held change and has no committed value of its own (Solid D-12,
  S-solid-14) — belong to the boundary, not the hold: the hold does not
  wait for them, and the boundary shows its fallback in their place. The
  fallback belongs to the frame of whatever armed the boundary (the mount, or
  the `on` change) and appears with that frame — possibly never, if that
  frame is itself held until the content is ready.

- **H-6 (Disarmed boundary forwards).** [F-5] Once a `loading` region has
  shown content it is disarmed: pending readers under it are forwarded into
  the instant's hold exactly as if the boundary were not there; the content
  stays on screen. `on` re-arms it: a change to anything `on` reads makes
  its readers leave the hold and the boundary show its fallback with that
  change's frame — *if* a reader under it is pending in that change's
  settle; with nothing pending the re-arm is a no-op and the content
  updates in place (S-ai-grid). The value `on` yields is never compared;
  children are not recreated. The `on` expression is a pass like any other
  (Solid D-17, R-11): when it reads ahead — it probes, or reads an equation
  that does, or its last pass did — its frame has landed and the fallback
  shows now beside the held frame (H-7, S-solid-21), even where it also
  reads a held value plainly (`on([latest id, filter])` with `filter` held
  re-arms now, S-solid-49); when it reads a held value plainly and does not
  read ahead, it is that hold's work and the swap lands with the hold's frame
  (`on(id)`, S-solid-48).

- **H-6a (A re-ask of what `on` reads re-arms; 2026-11-27, Solid's
  `Loading`, followed).** A value `on` reads *going pending* is a change
  (Solid documents it: "a plain write, an optimistic write, a source going
  pending or landing"): while a quiet re-ask (`refresh`, AC-4) of what `on`
  reads — or of what it is computed from — is out, the region is armed, and
  a reader under it computed from that re-ask is pending there (in Solid it
  is; AC-4's quiet is the hold's, which keeps the old screen where nothing
  is armed), so the fallback shows until the answer lands, though the value
  `on` yields is the same (`id = list[0]`, `loading on(id)`, `refresh
  list`). The interpreter kept the content (found by the apps hunt: a
  dashboard's polls blanked both panels in compiled code, not in `ref/`).
  To keep the content through a re-ask, key the region on a value the
  re-ask does not reach: a plain source (`source id := …`, set from the
  list where it is picked), or nothing (`loading`, armed only until it
  first shows). S-standing-write.

- **H-7 (Lanes).** [F-6, Solid D-25] A reader whose equation carries `lane(x)` (R-10)
  renders from `σ′` for `x` and what is derived from it, beside the held
  screen, and never holds the instant on its account. A pass that reads
  ahead does so with all of it (R-11): every plain read in it of a held
  value is the screen's, and it joins no hold (`x = 1 + n + (pending? n ? 1 :
  0)` shows `1 + 0 + 1` now while an action holds `n := 5`, and `x = 1 + k +
  (pending? n ? 1 : 0)` shows `1 + 0 + 1` now while the action holds `k := 1`
  beside it: S-solid-27's equation variants; S-posture-1). This depends on
  the pass's history, not only on what it reads now: the pass after one that
  probed still reads ahead though it probes nothing (S-solid-50: the instant
  that re-ran it commits beside the held value), and the pass after that is
  an ordinary reader of the held value, so the next instant that re-runs it
  joins the hold (H-3a; S-solid-50's one-pass variant). The exception is at
  the mount: a lane reader
  with no committed value has no committed world to show, so it is the
  mount's and holds instant 0 like any reader (S-hold-4; found by the
  oracle). A lane has identity — the probed
  source — and a pending reader in lane `x` holds every reader of lane `x`
  (S-solid-24: the header keeps `0` while `details` is pending under a
  disarmed boundary), unless an armed boundary catches it (then the lane
  reveals at once). A boundary whose `on` reads a probe shows its fallback
  now, beside the held frame (D-17, S-solid-21). `latest x` while `x`'s
  flight is pending is `x`'s committed value (the value an update is moving
  toward does not exist yet). A lane reader mounted mid-hold shows the
  committed world and reveals with the lane (D-25, S-solid-30). A branch a
  lane condition opens is a mainline mount, not derived from the probe: it
  attaches now — unless its content is born held, having read a write an
  open change holds plainly in its first pass (Solid D-1, decision 4 of
  #4695): then a fresh boundary there catches it and shows its fallback
  (S-solid-31), and with no boundary the branch does not attach until the
  landing and the old arm stays (S-solid-46; `latest x` inside the branch
  shows ahead at its own site). But pending work *inside* the lane —
  an `await` over `latest x`, a derivation of it that is pending — holds the
  lane: the lane's readers keep what they showed and reveal together when
  it lands. A lane hold and the instant's hold are independent on both sides.
  One reader is not held by a guess's lane: `latest x` of an optimistic
  guess (H-11) reads ahead of the guess's held lane, as every probe reads
  ahead of the instant's hold. It shows the guess — after a correction of a
  guess the screen never showed, the truth — beside the lane's held readers (S-solid-35 variant instant 2:
  `1 x1 / 5`; ruled 2026-10-26 by adopting Solid's position, DV-10). A lane
  of `latest` readers is not a guess's lane: there pending work inside it
  still holds its probes (S-solid-24).

- **H-8 (Nothing else reveals early).** [F-7] Content derived from a held
  instant — a derivation, a new mount's content, a boundary's content —
  appears with the commit. Only probes (H-7) and the fallbacks they arm show
  ahead of it.

- **H-9 (Verdicts).** [F-9] `pending? latest x` is the latest channel's
  own verdict — `x`'s own async is up — not the hold's (S-solid-27 instant
  4: `[false, x1]` beside the atomic pair's `[true, x0]`). `pending?` over
  a composite expression is the verdict of the reads inside it (S-solid-29).
  A verdict is final only at commit: lane readers
  are settled again after the hold decision, against the committed world, so
  a `pending?` that was `true` during settle reads `false` in the frame that
  commits the answer (found by `ref/`: S-hold-1 instant 3). `pending? x` is `true` iff `x`'s value in `σ` is
  not the final answer to a *new question*: an input changed and the answer
  is not committed, or a landed answer waits in a hold, or in-flight work
  declared `affects x`. A plain write an action holds is the first case:
  `pending? x` is `true` from the action's instant until its change
  commits (S-solid-8, S-solid-32). A re-ask (`refresh`, polling, a confirming refetch)
  is quiet: `pending? x` stays `false` and the fresh value reveals silently.
  A node with no committed value has no verdict (R-9). Pending is per node —
  per object key for structured values — never store-wide.

- **H-10 (A write is visible at its instant's settle).** [F-10] Between
  `x := v` in an imperative run and the end of that run, nothing sees `v`:
  not `σ`, not `σ′`, not a probe. The instant begins when the run ends
  (W-3); from then `v` is in `σ′` (probes see it) and in `σ` at commit.

- **H-11 (Optimistic).** [F-11, D-33, D-34] `guess x := e`, legal only
  inside an action body, declared or inferred (AC-3, AC-1b), and only on a source with a question (ST-5),
  writes a *guess* for `x`: from the instant's settle it is the graph's
  value (equations derive from it — S-solid-33: `related` re-asks from the
  guess) and the screen's, display-ahead — its readers are in a lane whose
  identity is `x` (H-7), so they show now unless pending work inside that
  lane holds it — and `latest x` shows the guess even then (H-7, DV-10).
  It is verdict-inert: `pending? x` is unaffected by the
  guess alone (S-solid-32, S-solid-35). A guess is an edit over the answers
  to the question it was written over: a write to an input of `x` from
  outside the guess's hold asks a new question, and that instant is held
  with the guess's hold until it commits (Solid D-34, S-44; ruled
  2026-10-28): the screen keeps the guess and the old input, `pending? x` is
  `true`, and the new question's answer is not the guess's truth — it neither
  confirms nor corrects the guess; it commits with the hold (S-solid-44). An
  input the guess's own action writes is the guess's question
  (S-solid-34). A functional guess (`guess x := v => …`, W-6) applies
  to `x` as the screen shows it: an input its action holds, the launching
  handler's own write included (AC-1), is not shown yet, so the updater
  sees the old answer (S-action-3; #33). `latest x` answers the guess
  (S-solid-33, S-solid-34 — the first draft said "unaffected"; Solid's
  D-25 and S-33 say otherwise). It lives as long as the hold it was made
  over: the hold's commit ends it and reveals the truth in the same frame;
  the hold ending without a commit reverts it. Two actions' guesses at one
  slot (the same key, or the whole value) are a second proposal for it, as
  two writes are (H-2): their holds are one, and neither action's writes
  reveal until both have returned (S-action-4; #33). A path guess's hold is its own action's
  (per key), except that a keyed source with a question is a projection of
  its answer: while an action's re-ask of it is in flight, every reader of
  it waits for that action, a declined guess's revert included (ruled
  2026-10-31: by design, a re-ask can touch every row). When `x`'s own question
  answers — the action's re-ask or one from outside it, compared with
  the guess, not with the truth the guess was made over (DV-19) — an
  answer equal to the guess confirms silently — the held answer
  is not pending (S-solid-34 instant 5); a different answer **corrects the
  graph now** (derivations re-derive from the truth, `pending? x` is
  `true`) while the screen keeps what it showed until the commit, and so do
  effects over it (S-guess-reask-refresh) and `latest x` of a guess the
  screen shows: a slot displaying a guess has the guess as its newest value
  (S-latest-reask; Solid D-22, decision 3 of solidjs/solid#4695) — and a guess the screen never showed is void
  (S-solid-33). An older question's late answer is superseded (R-4) and
  moves nothing (S-solid-34). When the body returns and nothing
  authoritative is in flight for `x`, the guess is corrected by the truth
  at hand, against the settled instant (S-solid-35; S-solid-26 variant).
  For a streamed source (ST-6) the truth at hand is its latest landed
  answer: a stream is never "in flight" in this sense, so a guess over it
  is confirmed or corrected by the next landing, or by the body's end
  against the current answer (S-ai-feed). Lowering and the full form:
  06-stores.

- **H-12 (Errors).** [F-12, D-41] An error value reaching a reader under
  `errored` sends that region to its fallback, which is then the display
  (H-4: readers behind it hold nothing and keep no change open — once it is the display: a fallback staged with a held
  change is not yet, and what is read beside the failed reader still holds that change; S-hold-10). An error
  is an answer: a held rejection is staged like a value and reveals with
  its frame — the fallback moves with the frame of the change whose answer
  caused it, and so does a recovery (S-solid-42: `1 | 1 | 1` stays until
  `slow` lands, then `2 | Error | 2` as one frame; the error stays the
  display through a retry, and recovering to the last good value is still a
  new answer, so the effect's arm runs). An effect's apply receives an
  error value like any answer (E-12); only pending withholds the apply. Pending is never an error: `errored` does not
  catch it — and it is not an answer either: an `errored` region on its
  fallback stays there while the content under it is pending, and leaves
  only when a value replaces the error (Solid D-41; found by `ref/`:
  S-hold-5 instant 2), while the change that asked again shows at once
  beside it (H-4, Solid F-3) — unless a `loading` above it is armed (re-armed by
  its `on`): that boundary takes the pending content behind the error
  fallback and shows its own fallback over both (S-hold-6; found by
  S-ai2-search, Solid's behaviour). A typed boundary (`fallback(e: A | B)`) takes only
  its classes; another class passes it to the boundary above as if it were
  not there, and a boundary showing a failure re-decides when the failure
  changes class (04 R-f-4; S-fail-1). An error that escapes every boundary
  halts the instant and the reactive system: for a failure that is a
  compile error (R-f-5), so only a panic can (R-f-3). Apply-block errors
  are imperative and ordinary; compute-half errors are values (E-12).

---

## Divergences from the oracle (Solid's `next`, `ref/oracle/`)

Every scenario is also run through the real runtime — Solid's `next` branch
built from source at the commit in `ref/SOLID_NEXT` (`2105ffb`, 2.0.0-rc.21;
`0847122` on 2026-10-26;
before that `2f7dc84` and `2a0da2f`, 2026-10-24;
the records before that date were found on the published rc.16 and all
re-run there): the oracle lowers the abstract syntax onto `solid-js` +
`@solidjs/universal` by interpretation, and the compiled runner's views go
through Solid's own compiler (`@solidjs/compiler`). Where the runtime shows
something other than the rule, the scenario records it in a
`## Divergences` section and the question is listed here until ruled. Every
repro in `ref/oracle/repros/` still reproduces on that commit.

- **DV-1 (The mount) — resolved 2026-10-22.** The first oracle run showed
  Solid rendering the mount partially; that was the harness mounting through
  `createRoot` + `insert` instead of the renderer's `render()`, which mounts
  the whole tree through one scheduled insert so uncaught async holds the
  first commit (Ryan: "I did something special in mount so that we render
  blank if we hit async outside boundary"). Through `render()` Solid holds
  the mount exactly as H-2 says. One rule changed on the way: a lane reader
  with no committed value is part of the mount's hold — there is no
  committed world for it to show (H-7; S-hold-4 instants 0–1 now ``).
- **DV-2 (A failed action) — ruled 2026-10-22.** Solid's: the plain
  writes a failed action held commit; only its optimistic state reverts.
  AC-1 now says so (S-solid-8 and S-solid-32 variants).
- **DV-5 (`pre`) — ruled 2026-10-23: Solid's.** `pre x` is `x`'s value
  before its most recent change (C-2, P-6 rewritten); the frame-indexed
  rule is withdrawn. S-core-1 now matches the oracle without divergences.
- **Lowering at JSX granularity (2026-10-24).** The oracle and the compiler
  used to insert an element's whole content through one render effect.
  Solid's compiled JSX gives each `{…}` child of an element its own insert,
  and makes a `{…}` outside an element (a fragment, a component's or a
  branch's view) a `memo`. The compiler now emits JSX that Solid's compiler
  lowers, so it has that shape by construction; the oracle lowers the same
  way by hand. Two records moved: DV-4 no longer shows in any scenario, and
  DV-10 appeared.
- **DV-10 (a held lane, per render effect) — reversed 2026-10-26: Solid's
  position adopted** (solidjs/solid#4284; `ref/oracle/repros/dv10-lane-effects.mjs`,
  found by S-solid-35's variant once the lowering matched JSX). The spec
  said a pending reader in lane `x` holds every reader of lane `x`, probes
  included, so the variant's instant 2 was `1 x1 / 1`, and DV-10 was ruled
  a Solid bug that morning (PR #2). Solid answered that a tracked
  `latest()` of a guess reads ahead of the guess's held lane (pinned in
  Solid's `verdict-contract.test.ts`, "the reader breaks out of the lane");
  its bug is the other grouping: one render effect reading both the guess
  and the probe freezes the probe. Solid is the source for holds, so H-7
  and H-11 now say so and the frame is `1 x1 / 5`. The open part of #4284
  (the one-effect grouping, the repro's `one` mode) shows in no scenario:
  every `{…}` is its own effect. Fixed on `next` too: at `2c9fdd9` the
  repro's `one` mode shows `1 x1 / 5`.
- **DV-13 (an empty fragment in the universal renderer) — a Solid bug,
  reproduced 2026-10-24; fixed on `next` 2026-10-26 (solidjs/solid#4274, fix #4276)** (`ref/oracle/repros/dv13-universal-empty.mjs`,
  found by S-ai2-search once its views went through Solid's compiler). In
  `@solidjs/universal`, an element whose children are all dynamic gets
  `null` markers, and each region keeps its place with a sentinel; a region
  whose value becomes an empty array (`<></>` compiles to `[]`) removes its
  sentinel, and what replaces it later is appended after its siblings. The
  DOM build uses comment markers and is not affected. The emitters wrote an
  empty view as `null`, which keeps its slot, until the audit of 2026-11-27
  removed the workaround: an empty view is `<></>` again (a block with no
  view still returns `null`, which is "nothing to show", not this case).
- **DV-7 (a rethrow from an inner error fallback) — a Solid bug, found
  2026-10-23 while lowering typed boundaries; fixed on `next` 2026-10-26
  (solidjs/solid#4270, fix #4277)** (`ref/oracle/repros/dv7-rethrow.mjs`).
  An outer error boundary that took an error rethrown from an inner
  boundary's fallback did not recover when the content did. It showed in no
  scenario: a typed boundary (R-f-4) and a reactive `catch` handed a failure
  of another class out of the fallback as a value, and a memo around the
  boundary threw it. That lowering went in the audit of 2026-11-27 (the
  repro shows `ok0` at the pin): the fallback throws a failure of another
  class itself, in the oracle and both client runtimes, as the server
  runtime always did.
- **DV-9, DV-11, DV-12, DV-14 (the server and hydration)** — Solid's server render
  and its hydrating client; recorded in 10-server.md.
- **DV-17 (a shared boundary merges mounts) — a Solid bug, ruled
  2026-10-26; reproduced 2026-10-25; fixed on `next` 2026-10-26
  (solidjs/solid#4283, fix #4302)** (`ref/oracle/repros/dv17-boundary-merges-mounts.mjs`,
  found by S-solid-5). Two branches mounted in separate instants, each
  reading a value one of two independent holds keeps (born held, D-1),
  stay independent — until both sit under one error boundary: then Solid
  merges the holds, and the first landing reveals nothing. Solid's rules
  do not say a boundary is a shared reader (D-4 "membership is the
  tick's"; D-3 "a render effect's mere existence entangles nothing"), so
  the spec keeps them independent. Ruled 2026-10-26 (Ryan): the merge is
  a Solid bug — a boundary reads nothing under it, so it entangles
  nothing. Filed as solidjs/solid#4283. The scenario keeps the ruled frame.
- **DV-16 (S-39, `latest` first) — a Solid bug, reproduced 2026-10-25;
  fixed on `next` 2026-10-26 (solidjs/solid#4275, fix #4281)**
  (`ref/oracle/repros/dv16-latest-first.mjs`, found by S-solid-39). A
  newly mounted reader that reads `latest s` before `n0` — a lane
  derivation that has never shown a value — publishes its branch with the
  slot empty instead of holding the mount; the `n0`-first order holds.
  Solid's own ruling (D-25) names the empty slot the violation. The spec
  frames stand; the interpreter holds in both orders (a reader that has
  never shown anything has no lane display to keep, so a read that throws
  holds the pass).
- **DV-8 (keyed projections) — a Solid bug, reproduced 2026-10-24; mostly
  fixed on `next` 2026-10-26 (solidjs/solid#4271, fix #4280)**
  (`ref/oracle/repros/dv8-projection.mjs`, found by S-ai2-search). A
  keyed equation lowers to `createProjection` over its memo; once the
  projection has held a value, a later failure of the memo is swallowed
  (the projection keeps its last value) and the memo's re-ask reports no
  `pending?`. The spec frames stand (the interpreter matches the agent's
  predictions, and the same app without `key` matches in Solid).
  Since the fix the projection reports its memo's errors and its re-ask's
  `pending?`. The two cases left in S-ai2-search (instants 2 and 4: no
  `searching…`) were ours, not Solid's (2026-10-27,
  `ref/oracle/repros/dv8b-projection-pending.mjs`): `pending? results`
  lowered to `isPending(() => proj)`, and Solid's probe judges the reads
  its thunk makes, never its return value — `isPending(() => store)` reads
  nothing and is `false` by design (D-23, A23). `pending?` over a
  structured value now reads its keys (`__rt.isPending`, the oracle's
  `pending` case), Solid's "whole-store questions are asked through
  reads"; S-ai2-search matches on every runner.
- **DV-18 (a keyed projection's rows miss later landings) — a Solid bug,
  reproduced 2026-10-26** (`ref/oracle/repros/dv18-projection-relanding.mjs`,
  found by S-ai2-search on the repin). A regression from DV-8's fix
  (solidjs/solid#4280, bisected to `1212b77`; `f811097` before it is
  fine): once a keyed projection over an async memo has taken its first
  landing, a memo per row — what a `for` row's `{r.name}` is — never sees
  a later landing, so the list and everything held with it keep the old
  rows. A render effect reading the rows directly follows. The spec frames
  stand. Filed as solidjs/solid#4305; fixed on `next` 2026-10-27 (shows
  in no scenario at `2c9fdd9`).
- **DV-19 (`latest` of a pending guess after a re-ask) — a Solid bug,
  fixed in 2.0.0-rc.22, no longer recorded** (solidjs/solid#4689; ruled in #4695, decision 3:
  D-22 "a slot that is displaying a guess has the guess as its newest
  value", D-34 "the screen, untracked reads and `latest` of the displayed
  slot keep the guess until the commit"). Found by the round 8 fuzzer on
  the chain4 reference desk regraded on rc.21
  (`ref/oracle/repros/dv19-latest-reask.mjs`). A re-ask from outside the
  action lands under a shown guess and corrects the graph; Solid's
  `latest(…)` answers the truth there, so a count read with `latest
  issues` shows the server's rows beside a list with a close in flight.
  S-latest-reask records `2 / 3` for `2 / 2` (and `2 / 4` in its variant)
  on the oracle and the compiled runtime. `untrack` answers the guess
  throughout. Built in Solid 2.0.1 (the repin of 2026-11-19): no longer
  recorded. (At the pin the repro's store mode, which nothing displays,
  still answers `latest=3`; decision 3 is about a slot that displays a
  guess, and the scenario, which displays it, is right on every runner. Not
  a divergence: noted by the audit of 2026-11-27.)
- **DV-20 (a guess read by effects alone reverts under the action's
  refresh) — a Solid bug, reproduced 2026-11-05** (solidjs/solid#4690,
  `ref/oracle/repros/4690-guess-reask-refresh.mjs`). With nothing
  rendering a source and an outside re-ask landed under a pending guess,
  an effect over it sees the old truth once the write lands, until the
  action's re-ask answers. D-34 says the guess waits for that answer.
  S-guess-reask-refresh's effect-only variant records it at instants 5
  and 6; a rendered reader of the source holds the effect's view too.
  Fixed in 2.0.0-rc.22; no longer recorded.
- **DV-21 (posture is per read) — not a divergence: Solid's rule as Solid
  runs it, followed; closed 2026-11-27.** The rule is now R-11's (the pass's
  posture, with its one-pass carry-over), and S-solid-27, S-solid-49 and
  S-solid-50 have Solid's frames on every runner; no row is recorded. What a
  program that wants per-read results writes is said by the advice
  `PROBE_BESIDE_HELD_READ` (99, guide): the two reads in computations kept
  apart up to the screen. History, for what cites it. Recorded 2026-11-06
  as Solid's ruling, not built (solidjs/solid#4695, decision 1: D-17, D-25;
  Solid's S-49 and S-50 `it.fails`): one probe in a pass made the whole pass
  a display-ahead reader, and a probe on its last run was carried into the
  next — a mixed `on([latest id, filter])` with `filter` held re-armed now
  (S-solid-49 instants 3–4, where the ruling said `p1 c1`), an equation that
  probed one source and read another held one plainly showed now
  (S-solid-27's second equation variant, `x 2` where the ruling said `x 1`),
  and an equation that probed once published the plain write that re-ran it
  beside the held value (S-solid-50 instant 2: `m 2 k 1` where the ruling
  said `m 2 k 0`). The spec kept the ruled frames until 2026-11-27.
  *Memo (2026-11-27).* Still so on Solid main 50a4bfdde and on 2.0.4, in
  plain Solid in a browser (`rx-review.noindex/solid-check`, `dv-21`): S-49
  shows `p1 [fallback]` where the ruling says `p1 c1`, S-50 `m 2 k 1` where
  it says `m 2 k 0`; Solid's own tests for both are `it.fails`. Its two
  issues, solidjs/solid#4698 and #4699, were closed as not planned on
  2026-11-06 with no comment. *Closed (2026-11-27, the user's decision, as
  for F-3/DV-25).* Solid closed both issues not planned; the language follows
  what Solid does. Read at the pin (`packages/signals/src/core`): the verdict
  bit of a node is set at the end of each pass from that pass's probes
  (`core.ts`, "a verdict reader is one only while it probes or reads a memo
  that does"), so a probe anywhere in the pass counts for all of it — a pass
  that probes after a plain read that joined a hold restarts as a reader
  ahead (`verdict.ts`, #4777) — it lasts one pass after (`seat.ts`, "D-25
  carry-over (S-50)"), and a pass that reads a memo with the bit set reads
  ahead too (`core.ts`; a render effect re-run by one, `scheduler.ts`
  `laneDirty`). The last part was not in the record: putting the probe into
  an equation of its own does not give per-read frames in Solid
  (S-posture-1's variant, every runner).
- **DV-22 (`pending?` under a new question under a guess) — Solid's ruling,
  not built** (#4695, S-44). An outside input change under a guess reads
  `pending? x` `false` (S-solid-44 instant 3); the ruled verdict is `true`.
  The screen is the ruled one. Still recorded on rc.22 (S-solid-44 instant 3).
  Inside a `loading on(sel)` region whose `on` reads the held input, the
  same probe reads `false` even where one outside it reads `true`, so
  `disabled={pending? x}` there does not disable (found by the eval board,
  2026-11-14: `eval/results/r15prep/repro/pending-probe-inside-held-region.*`,
  plain Solid in its `.spec.tsx`).
  *Memo (2026-11-27).* The core fault still reproduces on Solid main
  50a4bfdde and on 2.0.4 (`rx-review.noindex/solid-check`, `dv-22`): S-44
  shows `3 9 9 false` where the ruling says `true`, and Solid's test is
  `it.fails`. The held-region symptom no longer does: `disabled={pending? x}`
  inside a `loading on(sel)` region disables on both versions, and the probe
  outside reads the same — the eval repro of 2026-11-14 is fixed.
  *Filed (2026-11-28):* the user filed the core fault as solidjs/solid#5255
  (`isPending()` stays `false` while an input change's request is out under
  an optimistic guess — S-44's shape, `sel 3 | comments 9 | … | isPending
  false`).
- **DV-23 (a born-held branch under a display-ahead condition) — Solid's
  ruling, built in 2.0.0-rc.22, no longer recorded** (#4695, decision 4: D-1; S-46's plain row). A branch a
  probe opens whose content read the held write plainly attaches with its
  slot empty and removes the old arm (S-solid-46 instant 2: `0 d0`); ruled:
  it is born held and the old arm stays until the landing.
- **DV-25 (a reader out of an error state does not hold the change) — not
  a divergence: Solid's rule F-3, which the language follows; closed
  2026-11-26.** History, for what cites it. Recorded 2026-11-19 on the
  repin to Solid 2.0.1 as a regression (rc.21 and rc.22 held; plain Solid:
  `ref/oracle/repros/dv25-errored-reask.mjs`, `#2 nobody` at the re-ask). It
  is Solid's intended rule since 2.0.0-rc.23 (#4908, F-3 and F-12, its test
  E1; the plain-Solid draft `solid-main.noindex/drafts/3-errored-reask-write`
  says so, and is not to be filed). What the record met was not H-4, which
  already said that a reader behind a fallback holds nothing (S-hold-5,
  S-solid-38), but a `catch` lowered onto Solid as an error boundary whose
  fallback is the catch's value: under F-3 that boundary's content holds
  nothing, so a `catch` answer's reader stopped holding the next question
  in Solid while R-f-4 makes it an answer that holds. The same day
  `CATCH_NOT_ON_AWAIT` replaced S-module-1's catch over a read by an
  `errored` region, whose frame moved to `#2 nobody Z` (F-3's), so the
  record there matched its own frame from then on; the oracle settled a
  tail `await … catch` where it is awaited, as the compiled code did, which
  ended S-fail-2's client records; its hydrated record (`zzznone` at
  instant 6) no longer reproduces at the pin (30e7805: every runner holds
  there, as F-3 says — `other`'s reader is the display). Two instances were
  left, found by the probes of 2026-11-26 (`rx-t3.noindex/probes/f3`, 24
  programs × every runner): the interpreter held a change for an `if`
  condition or a `for` collection behind a shown error fallback, which
  Solid and H-4 do not (fixed: `behindErrorFallback`); and an `await …
  catch` not in tail position (inside an expression, a view's reader, a
  condition) was still an error boundary in the oracle
  and both emitters, so Solid released its reader (fixed: every `await` a
  `catch` takes is settled where it is awaited, `awaits.ts` `caught`). H-4
  now states F-3 and what still holds. Changed on the user's decision of
  2026-11-26: F-3 is Solid's deliberate rule, not a bug, so the language
  follows it (a Solid bug would have stayed a DV with a memo).
- **DV-34 (a store kept in another source is the store) — closed
  2026-12-11 (Simplify S1): the language now shares as Solid does** (06
  ST-2, ST-2d). Rounds F–H kept what was written apart from later writes (a
  held root moved, a kept keyed row left out of a reconcile, a path write
  copying what another place held), and the oracle's frames differed
  wherever a store was kept in another source (S-alias-1, S-alias-3,
  S-region-3 instant 6). The runtimes and the interpreter write in place
  now; where a whole value kept elsewhere would show a write, the checker
  refuses it with a copy (`ALIASED_STATE`). No divergence left.
- **DV-33 (a root write handed another store's proxy) — a Solid bug, open,
  2026-12-02** (`ref/oracle/repros/dv33-root-write-another-store.mjs`, plain
  Solid, the browser build). `setB(() => a)` where `a` is a store written
  whole since it was made takes `a`'s object as it was made: `b` shows
  `[1,2]`, not `[1,2,3]`; one level down (`setC(() => [a])`) and `snapshot(a)`
  are right; the server build is right. The runtime writes the root read
  through the proxy (`rootOf` in `rootSet`). Found while fixing re-check 15's
  F-C (`items := past[1]`). For the user to file.
- **DV-35 (a store's proxy inside a record written at a path stays a proxy)
  — a Solid bug, open, 2026-12-11** (`ref/oracle/repros/dv35-nested-proxy-path-write.mjs`,
  plain Solid, the browser build). The set trap takes a proxy given as the
  value as its raw, but not one inside a fresh record: `xs[0] := { ...xs[0],
  n: 30 }` puts the row's `subs` proxy in the raw, and a later keyed
  reconcile of the list, the row read through a node, swaps that slot whole,
  so another store holding the same `subs` stays `[1,2]` where the list shows
  `[1,2,3]`; writing `subs` again at its own key, the set trap takes it as
  its raw and both follow. The runtime does that after each path write
  (`unproxied` in `ref/compile/leaves.ts`). Found by Simplify S1's sequences
  fuzzer (seeds 7 and 17, nested records). For the user to file.
- **DV-32 (an action's older answer, landing last, is dropped) — the
  language's on purpose, 2026-12-02** (06 AC-1l). Solid's `action()` lands
  each run's writes as its awaits settle, whatever order the runs started
  in: two runs of a search, the older answering last, end on the older
  answer. The language keeps the answer of the run that asked last, R-4's
  rule for an equation applied to an action's own answer (S-action-7: the
  oracle's frame at instant 4 is `answer to a:2`, the language's `answer to
  ap:2`). Not a Solid bug, and not to be filed. *Round C1 (2026-12-02):*
  the language drops every write an older run makes after its `await` once
  a later run has started, to a place every run writes (a whole source, a
  path of written-out keys) or one a later run wrote — a constant, a helper
  action's write, a path (S-action-8: the oracle's frames at instants 4 and
  5 are `answer to ap:answer to ap:1` and `answer to a:answer to a:2`, the
  language's `none::1`, `none::2`); Solid lands them all. One more thing
  Solid does is the same in both: a read after an `await` in two runs held in
  one transaction sees the same committed value (plain Solid's
  `action(function* () { yield delay(100); setLikes(likes() + 1) })`, three
  quick clicks: 1, re-check 13's `tsx/q40t`), which the language refuses
  (AC-1h, *after an `await`*) rather than diverging: Solid's transaction is
  as designed.
- **DV-31 (an outer boundary keeps a rethrown failure after the inner one
  takes the next) — a Solid bug; open, 2026-11-28**
  (`ref/oracle/repros/dv31-rethrow-then-caught.mjs async own effect`, plain
  Solid; S-fail-10). Nested typed boundaries, `errored(e: NotFound) {
  errored(e: TooLong) { u } }`: `u` fails with `NotFound`, which the inner
  boundary's fallback throws on to the outer one (R-f-4). A change asks
  again, and the answer makes `u` fail with `TooLong`, the inner boundary's
  class. R-f-4 says the outer boundary re-decides and the inner one shows
  `TooLong`, as the interpreter does. Solid keeps the outer's `NotFound`
  fallback until a value lands. Three things together make it stick: the
  answer is pending in between (the synchronous form hands over); the inner
  boundary is made inside the outer one's content and handed out unread,
  as JSX nests `<Errored>` (made beside it and read in the content, it
  hands over); and the failing read is a render effect's, as `insert`'s is.
  With `createErrorBoundary` or `<Errored>`, two levels or three, the same.
  Main 510bb8d01, caba92afb and npm 2.0.4 alike. The oracle and both emitters lower a
  typed boundary as Solid's own `<Errored>`, whose fallback throws another
  class (the lowering DV-7's fix allowed). They show it as Solid does,
  recorded as an `oracle` divergence. The served runner shows it too. Not
  worked around: DV-7's old lowering (the fallback hands the failure out,
  a memo around the boundary throws it) changes the boundary's structure
  for every program to hide a bug in one. Earlier repro runs said plain
  Solid recovered "in every form tried". Every form tried read the inner
  boundary eagerly in the outer's content, which hides it. *Cause*
  (traced, repros/README): the reader going pending while the outer
  boundary shows its fallback is recorded at the outer boundary (D-38). Its
  next failure is caught by the inner boundary, and the outer is never told.
  Its `prune` keeps any errored reader, even one whose error a boundary
  below took. A pending phase anywhere in between is enough: the first
  failure may be synchronous or come from an answer. The candidate fix, an
  error boundary not keeping an errored reader that an error boundary below
  it has recorded (`caughtBelow`'s counterpart), gives S-fail-10's spec
  frames in the oracle with no divergence rows and leaves every other
  oracle scenario as it is. So the lowering is right as it stands. Filed as
  solidjs/solid#5261 (the repro and the candidate fix are in
  repros/README).
- **DV-30 (a guess on an optimistic store holds no switch once a refresh of
  it has landed) — a Solid bug; open, 2026-11-27; reduced 2026-11-28**
  (`ref/oracle/repros/dv30-refresh-then-guess.mjs`, the reduced form;
  `keyed-guess-refresh-tear.mjs`, the first; plain Solid; S-guess-filter).
  *Reduced (the user's, 2026-11-28):* neither the key, nor a refresh inside
  the action, nor a first action is needed. `createOptimisticStore(async ()
  => call(filter()), [])`, one plain `refresh(todos)` that lands, then an
  action that guesses (`setTodos(ts => [...ts, { id }])`) and awaits:
  `setFilter("open")` shows `open | a,z` where H-11 says `all | a,z`. Without
  the earlier refresh it holds; `createOptimistic` (a signal, not a store)
  holds; an unrelated signal written between the steps hides it. Torn on
  Solid main 50a4bfdde, 510bb8d01, caba92afb and npm 2.0.4 alike (run here). The first
  form, as found: `createOptimisticStore(async () => fetch(filter()), [], {
  key: "id" })` and an action that guesses a row, awaits and refreshes. On a
  fresh store a `filter` switch while the guess is out joins its hold (H-11,
  Solid D-34): the screen stays on the old filter with the guessed list. After
  one such add has settled (guess, answer, refresh landed), the next add's
  guess no longer holds the switch: the filter's reader shows `open` beside
  the old answer with the guess for as long as the action is out (`open |
  a,x,z` where the rule says `all | a,x,z`), then the new answer. Both
  emitters and the oracle show it (compiled code lowers a keyed equation a
  guess sits over to exactly that store); an unkeyed equation and a source
  with a question hold. The interpreter tore too, for a guess on any
  equation — ours, fixed (H-11 was read for a source with a question only).
  Found by the claims hunt (finding 4, `rx-hunt.noindex/claims/app/t/
  s01-solid-tear`, `s02-solid-fresh`). Recorded as an `oracle` divergence; the
  program is the guide's §3 shape and nothing is refused. Filed as
  solidjs/solid#5253 (the repro is the plain-Solid program).
  Unchanged at Solid main 510bb8d01 (2026-11-28: the repro prints the same
  frames on both pins, S-guess-filter's row still needed), and at caba92afb.
- **DV-29 (a reader misses a change after an effect's cleanup called an
  action) — a Solid bug, a regression in 2.0.4; fixed on Solid main
  510bb8d01 (solidjs/solid#5236, issue #5233), not in a release yet**
  (`ref/oracle/repros/cleanup-action-write.mjs`, plain Solid;
  S-effect-cleanup-action). A part that registers with its root in an effect
  and unregisters in the effect's cleanup (EF-5), through an action, is the
  shape of a dialog kit (Kobalte's `Title`). When `if` ends the part, the
  cleanup's action runs while its owner is disposed; from then on a render
  effect over a memo of the root's record misses the next change: the
  trigger keeps `F` while the part shows (`Ft` where the rule says `Tt`). A
  plain write in the cleanup does not do it, nor the same write in the
  effect's body. Solid 2.0.3, 2.0.0, rc.23 and rc.21 show `Tt`; 2.0.4 (its
  development and production builds) and main at 30e7805eb and 50a4bfdde
  show `Ft` — not #4906's, then. Among 2.0.4's 16 commits to the signals,
  #5124 ("a removed row's cleanup can call an action during teardown") and
  #5161 ("a cleanup during its landing never merges it") touch exactly
  this; not bisected (Solid is not rebuilt here). Recorded as an `oracle`
  divergence; the program is ordinary and nothing is refused. Found when the
  examples moved onto the pinned Solid (2026-11-27): `examples/rx-packages`
  `live.mjs`, Kobalte's popover, select and tooltip, whose rewrites
  unregister so, differ from the originals at the reopening step (their
  `causes.json` named DV-29). *Memo (2026-11-28):* filed by the user as
  #5233 (cause: #5161) and fixed by #5236 ("a landed transaction stops being
  the flush's, so a cleanup's action never swallows the next write"). At the
  pin 510bb8d01 the repro's `action` gives `F | T | F | T | F` as `plain`
  does, and every runner shows `Tt` at S-effect-cleanup-action's instant 4:
  its `oracle` row is removed, and `examples/rx-packages`' DV-29 causes with
  it (the rewrites agree with the originals at the reopening step). Released
  2.0.4 still has it; the runtime's peer (`>2.0.4`) leaves 2.0.4 out.
- **DV-4 (S-37 row 2 under a boundary) — a Solid bug, reproduced
  2026-10-23; fixed on `next` 2026-10-26 (solidjs/solid#4269, fix #4278)** (`ref/oracle/repros/dv4-signals.mjs`). Under a
  `<Loading>` that has shown content, a derived store's per-key verdicts
  (`isPending(() => state.a)`) read `false` while the derive re-asks —
  when the verdict is read in the same computation as the value. Outside a
  boundary, for an async memo under the same boundary (S-solid-26), or with
  the verdict in its own `{…}` hole — which is how compiled JSX reads it —
  they read `true` as D-30 says. Since the lowering matches JSX
  (2026-10-24) S-solid-37 shows the ruled frame on every runner.
- **DV-3 (S-22 row 3′) — a Solid bug, reproduced 2026-10-23; fixed on
  `next` 2026-10-26 (solidjs/solid#4268, fix #4282).** A render
  effect created inside a re-armed boundary's fallback, reading data the
  same change made pending, holds the content's reveal: content that lands
  first is withheld until the fallback's own data lands. Any compiled JSX
  fallback has such an effect (`<p>Meta {meta()}</p>` is an element plus an
  `insert`); Solid's pinned test reads the data directly in the fallback
  function and misses it. Standalone repro, signals only:
  `ref/oracle/repros/dv3-signals.mjs` (README there). The scenario keeps
  the ruled frame.

## What this document inherits without ruling

- Solid Q-7 (`loadingValue` after a shown failure) and the U-table items in
  `OPEN-QUESTIONS.md`. Scenarios that touch them are marked `inherits Q-n`
  and the expected frame is whichever column Solid rules.

## Scenarios

Ports of Solid's `SCENARIOS.md` are `S-solid-n` (same `n`); `S-hold-n` are
this spec's own. Ported so far: S-1, S-2, S-3 (branch-mounted form), S-4, S-6, S-7, S-10,
S-11, S-12, S-13, S-14, S-16, S-17, S-18, S-19, S-21, S-22, S-24, S-25,
S-26, S-27, S-29, S-30, S-31, S-36, S-38, S-40, S-41,
S-42+S-43, and with 06: S-8, S-9 (inverted — no escape), S-15, S-20,
S-26 rows 4–7, S-32, S-33, S-34, S-35, S-37, and with 03 RG-8: S-23;
S-28 (imperative probes, R-12), S-39 (one reader, two orders; DV-16) and
S-5 (two roots as two branches of one app — MO-1c; DV-17); since #4695
(2026-11-06): S-27's memo case (S-solid-27's equation variants), S-44,
S-46, S-48, S-49 and S-50. Two of Solid's rows are not ported: S-45 (a
first answer and an action landing in one tick — a scenario instant carries
one event) and S-47 (`try/catch` around a reactive read, D-42 — `.rx` has
no such form: a reactive failure is taken by an `errored` region, which
is a channel, a `catch` follows only an `await` (R-f-4), and `try` is
imperative only). Divergences found and fixed
by porting are recorded in the rule they changed. Solid's probe columns
(`latest(x)`, `isPending(x)` beside a screen) are untracked reads; an
on-screen probe in a held lane of `latest` readers keeps what it showed
(D-25, S-solid-24; a guess's lane does not hold its `latest` probe — H-7), so
ports show the probe only where it is not in the held lane.

Scenario actions gain `resolve x v` and `reject x e`, which land the current
flight of equation `x`. A plain `await` takes one answer of a flight: landing a
flight again is a stream's landing, which only `await*` takes (ST-6; S-hold-11). Frames list, per instant, the screen and the probe
verdicts a reader of `pending? x` would show.

- `S-hold-1`: first load reaches a boundary; later update is held; `latest`
  on the control, `pending?` on the content (F-2, F-6, F-9).
- `S-hold-2`: shared input, three panels, slowest wins; one `on` boundary
  releases its panel (F-2, F-4, F-5).
- `S-hold-3`: joining — second write during a hold lands in the same `σ′`
  (H-3).
- `S-hold-4`: lane: `await` over `latest x` holds the lane, not the instant
  (H-7).
- `S-hold-5`: `errored` under a hold; error is an answer (H-12).
