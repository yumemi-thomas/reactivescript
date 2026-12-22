// Labels the report applies to a case, a control or a whole app's verdicts in some modes, each with its reason. They are
// the benchmark's own corrections and caveats, kept apart from the measurement (the raw results are unchanged):
// - `invalid`: the case does not measure what it says in that mode; it leaves the denominator (listed apart);
// - `build-failure`: the edited program does not build for a reason the line rule does not count; neither caught nor
//   missed (listed apart, in the denominator);
// - `faulty-control`: a legitimate variant whose drive check fails for a reason of its own (the control or the drive),
//   not an RX verdict; its runtime failure is not counted as a false positive;
// - `flaky`: a runtime outcome that differs between repeated runs; shown with the label, counted as measured.
// `attribution` says why a verdict moved between two reports when the reason is not the compiler: a change of the
// reviewed declarations (an input of the benchmark) or a correction of the harness. Each applies only when the earlier
// report predates that change (`before`, matched against its path): between two later reports the input and the harness
// are the same on both sides, and a move there is the compiler's or the policy's.
const ALL = ["reviewed", "generated", "permissive"];
const DRAFTED = ["generated", "permissive"];
export const labels = {
  p40: { kind: "invalid", modes: DRAFTED, why: "its edit is to the reviewed host.d.rx (`export pure fn px(...)`), which the drafted modes remove: there is nothing to edit" },
  q15: { kind: "invalid", modes: ALL, why: "the probe's premise does not hold on this stack: solid-query 6 runs `onMutate` inside `mutate`'s action, so the optimistic row shows for no variant, the control qc08 included" },
  // (2026-12-15, after review) one label per mode where the reason differs: in generated mode the build refuses t49 for the
  // control's own draft refusals, so there it measures nothing about the mistake
  t49: [
    { kind: "build-failure", modes: ["reviewed", "permissive"], why: "the package build refuses it (TS2769/TS2339 at the readers of the session's options in board.rx and issue.rx), not on the edited line in session.rx: the line rule does not count it" },
    { kind: "build-failure", modes: ["generated"], why: "the package build refuses it, as it refuses the mode's control, for the drafts' undecided defaults (IO_IN_FN on session.rx's `fetchMe`, MODULE_NOT_FOUND for the features package); TypeScript's TS2769/TS2339 elsewhere are there too: no evidence about the mistake either way" },
  ],
  qc09: { kind: "faulty-control", modes: ALL, why: "its drive check \"another todo's detail starts fresh\" fails by the control's own design (the draft is seeded from the todo, so it does not start empty): a control/drive mismatch, not an RX verdict" },
  f05: { kind: "flaky", modes: ALL, why: "its runtime outcome alternates between runtime-error and silent-wrong across repeated runs (missed either way)" },
};
export const attribution = [
  { app: "kobalte", modes: ["reviewed"], ids: ["k13", "k14", "k15", "k16", "k17"], kind: "input", before: /baseline-2026-12-14/, why: "the reviewed Kobalte declarations gained `controls(…)` (MO-11t) for the documented pairs: a change of the benchmark's reviewed inputs, not only of the compiler" },
  // `compilerIfMovedIn` (2026-12-15, after review): the harness correction does not touch that mode, so a case that moved
  // there too, from missed to caught with the same RX codes, moved because of the checker (t50: NAMED_NOT_CALLED on the
  // native ui package, whose signature is the same in every mode, was missed by the baseline's reviewed mode too)
  { app: "tracker", modes: DRAFTED, ids: "*", kind: "harness", before: /baseline-2026-12-14/, compilerIfMovedIn: "reviewed", why: "the drafts are written before the tracker's packages build (apps/tracker/app.mjs): the baseline's generated tracker measured a failed features build (MODULE_NOT_FOUND), not the drafts" },
];
/** The label of a case or control in a mode, if any. */
export const labelOf = (id, mode) => [labels[id] ?? []].flat().find(l => l.modes.includes(mode)) ?? null;
/** Every label, one per (id, modes) entry. */
export const labelList = () => Object.entries(labels).flatMap(([id, l]) => [l].flat().map(x => ({ id, ...x })));
/** Why a case's verdict moved, when the reason is an input or the harness rather than the compiler. */
export const attributionOf = (app, id, mode, beforeFile = "") => attribution.find(a => a.app === app && a.modes.includes(mode) && (a.ids === "*" || a.ids.includes(id)) && (!a.before || a.before.test(beforeFile))) ?? null;
