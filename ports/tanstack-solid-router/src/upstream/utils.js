// packages/solid-router/src/utils.ts of TanStack Router at 6625031e4a7bd0995710805feda7765b7bf0a403 (@tanstack/solid-router 2.0.0-rc.12): types removed
// and JSX compiled by build.mjs. Do not edit.
import * as Solid from "solid-js";
function useIntersectionObserver(ref, callback, preload) {
  Solid.createEffect(
    () => [ref(), preload()],
    ([r, mode]) => {
      if (mode === "viewport" && r && typeof IntersectionObserver === "function") {
        let active = true;
        const observer = new IntersectionObserver(
          (entries) => {
            if (active) {
              callback(entries.pop());
            }
          },
          { rootMargin: "100px" }
        );
        observer.observe(r);
        return () => {
          active = false;
          observer.disconnect();
          callback();
        };
      }
      if (mode) {
        return () => callback();
      }
      return void 0;
    }
  );
}
export {
  useIntersectionObserver
};
