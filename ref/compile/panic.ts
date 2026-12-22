// AC-7a (2026-12-16): a failure an action lets out that nothing takes. The checker has every action catch what its body can
// fail with (R-f-6), so this is a panic: a mistake in the program, or in the library it calls. It is the app's
// (`app.asyncError`), and the console says so, in production too: a click that does nothing and says nothing cannot be
// found. One an awaiting action or a JavaScript caller takes is theirs to handle or to let out, and is not said here.
const Settled = Promise;   // Solid puts another in its place while it hydrates

/** `p`, an action's promise. Whoever awaits it, or calls `then` or `catch` on it, reads its `constructor` first (the
 *  language's own way to make the promise that follows), which says it is taken. */
export function watched<T>(p: Promise<T>, failed: (e: unknown) => void): Promise<T> {
  let taken = false;
  p.catch(e => { failed(e); if (!taken) console.error("[reactivescript] an action failed, and nothing caught it: what it wrote and had not shown yet is dropped.", e); });
  Object.defineProperty(p, "constructor", { configurable: true, get() { taken = true; return Settled; } });
  return p;
}
