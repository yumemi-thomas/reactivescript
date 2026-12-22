// Hand review of catches whose diagnostic is on the edit but does not name the mistake (the report keeps the automatic
// verdict and adds this text). `rx: "not-relevant"` drops a catch (none today); `rx: "relevant"` counts a diagnostic the
// line rule placed elsewhere: a manual promotion, which the report counts apart (raw: the line rule alone; adjusted:
// with the promotions and labels). `actionability`:
// "misleading" means the fix the diagnostic asks for leaves the mistake's harm in place. A note on a missed case is
// shown beside its runtime outcome.
export default {
  r24: { rx: "relevant", text: "PROMISE_CALLBACK is reported at the route statement's first line (104) for the `.catch` the edit adds on 109: it names the `.catch`, but warns of ordering, not of the swallowed failure" },
  t09: { rx: "relevant", text: "COMPONENT_AS_VALUE is reported on the issue route's `createRoute` (line 29), two lines above the edited route tree: \"component IssuePage is carried by createRoute(…), but nothing renders it\", which is the mistake's consequence" },
  t49: { text: "TypeScript does see it: TS2769/TS2339 at the readers of the session's options in board.rx and issue.rx (and the package build refuses it), not on the edited line in session.rx, so the line rule leaves it uncounted" },
  q15: { text: "the probe's premise does not hold in solid-query 6: `mutate` is a Solid action and `onMutate` runs inside it (build/dev.js, the comment above `useMutation`), so a `setQueryData` there is held until the transition settles and no optimistic row shows even for the control qc08 (`createOptimistic` is the optimistic tool). Not counted as runtime evidence" },
  q02: { actionability: "misleading", text: "INSTANTIATION_NOT_BOUND asks to bind the client (`x = makeClient()`); binding it still gives the provider and the query different clients (the split cache is the harm)" },
};
