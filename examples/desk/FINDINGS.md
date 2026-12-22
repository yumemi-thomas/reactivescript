# What writing this app showed

Written on 2026-12-22 from `guide/` alone, as a new user would: a list with a search in the URL and pages, a ticket with
edits shown before the server answers, comments, a form the server can refuse, settings kept in the browser.

## Fixed since

| What happened | Now |
| --- | --- |
| The app's own `./api` was not imported: the page threw at start | it is an import like any other |
| `rx-tsc` passed a page the build refused (nothing on screen until the first answer) | `rx-tsc` and the editor say it too, and name the component that reads |
| Two edits finishing together gave two notices one id (`let id = last + 1; last := id`), and nothing said so | `LOST_UPDATE`. Two `notify` calls in one change still gave one id with `latest last`: that is `STALE_OWN_READ` now, and `notices.rx` computes the id inside the write |
| A guess after `if (row == null) return` was a type error | accepted |
| `text := t => t === "" ? sent : t`, which keeps newer typing, was refused as stale | accepted |
| `let saved = await f(); ticket := saved` needed two lines | `ticket := await f()` |
| `Array.isArray` was unknown | built in |
| One mistyped declaration gave an error at every use of its name | one error |
| The guide did not show how to start a project, or a typed list with a key | `guide/app.md` does |

## The page that stays pending

A bug of Solid, not of the language: this program uses `@solidjs/signals` alone. After `close()` the count should be 0. It
stays at 1, though nothing is loading any more. It needs all of: an action that writes a signal and refreshes an answer; a
memo that reads the signal and a projection of that answer; another memo of the answer; and one effect that reads both
memos (Solid merges the attributes of a component into one). `ListPage` avoids it with `Pager` as a component of its own.
It is in 2.0.0 to 2.0.6 and in `main` of 2026-12-22 (3f719984). No issue on the Solid repository describes it.

```js
import { action, createMemo, createProjection, createRenderEffect, createRoot, createSignal, flush, refresh } from "@solidjs/signals";

const wait = (value, ms) => new Promise(r => setTimeout(() => r(value), ms));
const fetchList = () => wait({ rows: [{ id: 1 }, { id: 2 }], total: 9 }, 20);

let close;
createRoot(() => {
  const answer = createMemo(() => fetchList());
  const rows = createProjection(() => answer().rows, [], { key: "id" });
  const total = createMemo(() => answer().total);
  const [picked, setPicked] = createSignal([1]);
  const shown = createMemo(() => picked().filter(id => rows.some(r => r.id === id)));

  createRenderEffect(
    () => `picked=${shown().length} total=${total()}`,
    text => console.log("screen:", text)
  );

  close = action(function* () {
    yield wait(null, 20);
    setPicked([]);
    refresh(answer);
  });
});

flush();
await wait(null, 100);
console.log("close()");
close().then(() => console.log("action done"));
await wait(null, 1000);
console.log("end");
```

## Left as it is

- The router's components log `RUN_WITH_ANCESTOR_OWNER` in development. It comes from `@solidjs/router`.
- Searching on every letter asks the server each time, and Solid says so in development. Late answers are dropped, so
  the page is right.
- `search.q` is `string | string[] | undefined`, so the app has `one(…)`. A URL can repeat a parameter: the refusal is
  fair.
