// The upstream fixture suite is supplemented with deterministic rectangles,
// so the same placement failures can be reproduced by index on each run.
import { deepStrictEqual } from "node:assert/strict";
import { computePositionFromRects } from "./floating.mjs";

export function compareGeometry(original) {
  let seed = 3811;
  const number = () => (seed = seed * 16807 % 2147483647) / 2147483647 * 200;
  const rect = () => ({ x: number(), y: number(), width: number(), height: number() });
  const placements = ["left", "right", "top", "bottom"].flatMap(side => [side, side + "-start", side + "-end"]);
  for (let i = 0; i < 10000; i++) {
    const args = [rect(), rect(), rect(), {
      placement: placements[i % placements.length],
      flip: i % 3 ? { fallbackPlacements: placements, padding: number() } : false,
      rtl: !!(i % 5),
      shift: {
        limit: i % 2 ? true : { offset: number() },
        mainAxis: !!(i % 7), crossAxis: !!(i % 9),
        padding: { top: number(), bottom: number() },
      },
      offset: { mainAxis: number(), crossAxis: number() },
      size: { padding: number() },
    }, {
      origin: rect(), scale: rect(),
      arrow: i % 4 ? { ...rect(), padding: number() } : undefined,
    }];
    const expected = original(...structuredClone(args));
    deepStrictEqual(computePositionFromRects(...args), expected, "floating geometry case " + i);
  }
}
