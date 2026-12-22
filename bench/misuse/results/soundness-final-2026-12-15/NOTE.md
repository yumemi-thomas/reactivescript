# soundness-final-2026-12-15

The soundness round's final build (stages 1–2, stage 3 taken out with the
"made once" fix kept, stage 4 trust facts and one mutator list; spec/14 §9.10–9.11).
Run 2026-12-15 18:22–19:31 JST, 1-minute load 3–18 from other work.

- `vs-after5.json`: `node lib/before-after.mjs` against `after5-2026-12-15`:
  0 newly caught, 0 regressions, every mode's totals equal.
- Row by row (870 rows: rx/ts/projected codes, rx-tsc rows, advice, label, the
  first RX message, the runtime outcome and failed checks, errors' first lines):
  1 difference from after5, q38 permissive, whose "hydrate: the detail shows the
  first todo" check alternates between runs (after3 and after5 fail it, after4 and
  this run pass it); its outcome is silent-wrong in both. 0 differences from
  `soundness-2026-12-15`.
