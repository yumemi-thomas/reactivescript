// RG-1c: the region `{if x { … }}` opens, and what `x` is in it. Solid's narrowed accessor throws once the region is gone;
// here a closure that outlived its region (a timer, a debounced call, work after an `await`) reads `x` as it last was there:
// never the next entity, and never nothing. A source's store is one proxy for whatever it holds, so what is kept is a copy
// (SC-2d's `keep`). The server never reads one late: it uses Solid's `Show` as it is.
//
// `{if x != null { … }}` (2026-12-21): `is` tests `when`, which is `x` itself, so that an id of 0 or an empty text opens the
// region too. Solid's `Show` is given the test's answer, and `x` is read beside it.
import { Show, onCleanup, untrack } from "solid-js";
type Item = () => unknown;
type Props = { when: unknown; is?: (v: unknown) => boolean; fallback: unknown; children: (item: Item) => unknown };
const show = Show as unknown as (p: object) => unknown;
/** The server's: nothing there reads `x` late. `Show` runs only a child that takes a parameter inside the region: without one
 *  its content is numbered otherwise than in the browser, which then makes it again (hydration). */
export function ServerShown(props: Props): unknown {
  const is = props.is;
  return !is ? show(props) : show({ get when() { return is(props.when); }, get fallback() { return props.fallback; }, children: (_: Item) => props.children(() => props.when) });
}
export const shown = (copy: (v: unknown) => unknown) => function Shown(props: Props): unknown {
  let last: unknown, open = false;
  const is = props.is;
  return show({
    get when() { const v = props.when; open = is ? is(v) : !!v; if (open) last = v; return is ? open : v; },
    get fallback() { return props.fallback; },
    children: (item: Item) => {
      let ended: { last: unknown } | undefined;
      onCleanup(() => { try { ended = { last: untrack(() => copy(last)) }; } catch { ended = { last }; } });
      return props.children(() => {
        if (ended) return ended.last;
        if (is) { const v = props.when; return is(v) ? (last = v) : last; }
        if (open) return item();
        try { item(); } catch { /* closing: only for the subscription, `x` may hold again before the region goes */ }
        return last;
      });
    },
  });
};
