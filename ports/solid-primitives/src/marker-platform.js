import { createRoot, createSignal, getOwner, onCleanup, runWithOwner } from "solid-js";

export function connect({ searchPattern, excess }) {
  const SANITIZE_REGEX = /[^\w\s]/g;
  const SPLIT_WORDS_REGEX = /\s+/g;
  const NEVER_REGEX = /.^/;
  function makeSearchRegex(search) {
    const pattern = searchPattern(search, SANITIZE_REGEX, SPLIT_WORDS_REGEX);
    return pattern ? new RegExp(pattern, "gi") : NEVER_REGEX;
  }
  const disposeAll = (list) => {
    for (const item of list) item.dispose();
  };
  function createMarker(mapMatch, options) {
    const { cacheSize = 100 } = options ?? {},
      toReuse = [],
      owner = getOwner(),
      limitCache = () =>
        toReuse.length > cacheSize && disposeAll(toReuse.splice(0, excess(toReuse.length, cacheSize)));
    onCleanup(() => {
      disposeAll(toReuse);
      toReuse.length = 0;
    });
    return (string, regex) => {
      let match = regex.exec(string),
        lastIndex = 0,
        reuseIndex = 0;
      if (!match || !match[0]) return [string];
      const parts = [],
        reusableList = [];
      do {
        const matchText = match[0];
        let reusable = toReuse[reuseIndex];
        if (reusable) {
          reuseIndex++;
          reusable.set(matchText);
        } else {
          runWithOwner(owner, () => {
            createRoot((dispose) => {
              const [text, set] = createSignal(matchText, { ownedWrite: true });
              reusable = { el: mapMatch(text), set, dispose };
            });
          });
        }
        lastIndex !== match.index && parts.push(string.slice(lastIndex, match.index));
        parts.push(reusable.el);
        reusableList.push(reusable);
        lastIndex = match.index + matchText.length;
      } while ((match = regex.exec(string)));
      toReuse.splice(0, reuseIndex);
      parts.push(string.slice(lastIndex));
      onCleanup(() => {
        toReuse.push.apply(toReuse, reusableList);
        setTimeout(limitCache);
      });
      return parts;
    };
  }
  return {
    createMarker,
    makeSearchRegex,
  };
}
