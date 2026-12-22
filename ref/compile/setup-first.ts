// E-4 (2026-12-15, third review): a waiting setup call's arguments, read once. Shared by the client runtime (rt-web.ts),
// the server runtime (rt-server.ts) and the oracle (oracle/lower.ts), each handing in its own Solid.
//
// A setup call given a value that may still be pending (`x = makeBox(peek(props.name))`, the prop from an ancestor's
// `await`) is made from its arguments' first answer (`__rt.instance`). The arguments are the program's expression,
// evaluated as JS evaluates it: a conditional's dead arm and a short-circuited operand never run, by a
// memo that is run again when a value they found missing answers (a `peek` of one in them waits like any read). The window
// is the arguments' own pass, by owner identity, so a memo or effect they happen to run is not affected.
// A later change never evaluates the arguments again (no repeated call, no repeated side effect).
//
// Before (2026-12-14): the arguments were read untracked and the emitters listed, syntactically, the sub-expressions
// that may be pending, as a separate `deps` thunk read tracked first. That evaluated those sub-expressions a second time
// and outside their control flow: `peek(false ? a() : "safe")` called `a()`.
//
// The arguments are read untracked, under an owner of their own below that memo (2026-12-16): the pass that succeeds leaves
// the memo with nothing to follow, so it is never run again, and what an argument made, and the owner it was handed
// (`branch(factory, current())`), live as long as the component. Read tracked, as before, they were disposed as soon as a
// value an argument had peeked changed: Solid Primitives' `createSubRoot`, `createDisposable` and `createSharedRoot`, whose
// default owner is their caller's, lost their roots. A pass that finds a value missing is made once more, tracked: an
// untracked read waits too, but does not place the memo after the equation it waits for, and the memo run before it read
// `undefined` (an alias of a pending prop).

type Prims = {
  createMemo: (f: () => unknown) => () => unknown;
  createOwner: () => unknown;
  getObserver: () => unknown;
  getOwner: () => unknown;
  /** Whether a failure is a read of a value that is not there yet. */
  pending: (e: unknown) => boolean;
  runWithOwner: <T>(owner: never, f: () => T) => T;
  untrack: (f: () => unknown, label?: unknown) => unknown;
};

export function setupFirst(s: Prims) {
  let window: unknown = null;
  const inArgs = () => window !== null && s.getOwner() === window;
  /** `peek(x)`: an untracked read; in the arguments' pass, which is one already, the read itself. */
  const peek = (f: () => unknown, label?: unknown): unknown => inArgs() ? f() : s.untrack(f, label);
  /** Whether a read here waits for its value and asks (a server function's question, a caught read), as in a memo: the
   *  arguments' pass observes nothing itself. */
  const reading = () => inArgs() || s.getObserver() !== null;
  /** The first answer of `args`: the returned function reads it once and keeps it. */
  const first = (args: () => unknown): (() => unknown) => {
    let taken = false, value: unknown;
    const pass = (owner: unknown, run: () => unknown) => { const was = window; window = owner; try { return run(); } finally { window = was; } };
    const memo = s.createMemo(() => {
      const owner = s.createOwner();
      try { return pass(owner, () => s.runWithOwner(owner as never, args)); }
      catch (e) { if (!s.pending(e)) throw e; }
      return pass(s.getOwner(), args);
    });
    // `args` answers a list: none yet is an instance another setup call is given (`createBox(inner)`), read by that call's
    // untracked pass before this memo was run again for the value both wait for. A memo made to read it brings it up to date.
    const answer = () => memo() ?? s.runWithOwner(s.createOwner() as never, () => s.createMemo(memo)());
    return () => { if (!taken) { value = answer(); taken = true; } return value; };
  };
  return { peek, first, reading };
}
