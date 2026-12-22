export function connect({ selectionDelta, attributeAction }) {
  const stringMaskRegExp = {
    9: /\d/,
    0: /\d?/,
    a: /[a-z]/i,
    o: /[a-z]?/i,
    "*": /\w/,
    "?": /\w?/,
  };
  const stringMaskToArray = (mask, regexps = stringMaskRegExp) => [...mask].map((c) => regexps[c] || c);
  const regexMaskToFn = (regex, replacer) => (value, selection) => [
    value.replace(regex, (...args) => {
      const replacement = replacer(...args);
      const index = args[args.length - 2];
      selection[0] += selectionDelta(index, selection[0], replacement.length, args[0].length);
      selection[1] += selectionDelta(index, selection[1], replacement.length, args[0].length);
      return replacement;
    }),
    selection,
  ];
  const maskArrayToFn = (maskArray) => (value, selection) => {
    let pos = 0;
    maskArray.forEach((maskItem) => {
      if (value.length >= pos + 1) {
        if (typeof maskItem === "string") {
          const index = value.slice(pos).indexOf(maskItem);
          if (index !== 0) {
            value = value.slice(0, pos) + maskItem + value.slice(pos);
            selection[0] += (selection[0] > pos) * maskItem.length;
            selection[1] += (selection[1] > pos) * maskItem.length;
          }
          pos += maskItem.length;
          return;
        }
        const match = value.slice(pos).match(maskItem);
        if (!match || match.index === undefined) {
          value = value.slice(0, pos);
          return;
        } else if (match.index > 0) {
          value = value.slice(0, pos) + value.slice(pos + match.index);
          pos -= match.index - 1;
          selection[0] -= (selection[0] > pos) * match.index;
          selection[1] -= (selection[1] > pos) * match.index;
        }
        pos += match[0].length;
      }
    });
    return [value.slice(0, pos), selection];
  };
  const anyMaskToFn = (mask, regexps) =>
    typeof mask === "function"
      ? mask
      : typeof mask[1] === "function" && mask[0] instanceof RegExp
        ? regexMaskToFn(mask[0], mask[1])
        : maskArrayToFn(Array.isArray(mask) ? mask : stringMaskToArray(mask, regexps));
  const createInputMask = (mask, regexps) => {
    const maskFn = anyMaskToFn(mask, regexps);
    const handler = (ev) => {
      const ref = ev.currentTarget || ev.target;
      const [value, selection] = maskFn(ref.value, [
        ref.selectionStart || ref.value.length,
        ref.selectionEnd || ref.value.length,
      ]);
      ref.value = value;
      ref.setSelectionRange(...selection);
      return value;
    };
    return handler;
  };
  const createMaskPattern = (inputMask, pattern) => {
    const handler = (ev) => {
      const value = inputMask(ev);
      const ref = ev.currentTarget || ev.target;
      const prev = ref.previousElementSibling;
      const fn = attributeAction(value);
      prev[fn]("data-mask-value", value);
      prev[fn]("data-mask-pattern", pattern(value).slice(value.length));
      return value;
    };
    return handler;
  };
  return {
    anyMaskToFn,
    createInputMask,
    createMaskPattern,
    maskArrayToFn,
    regexMaskToFn,
    stringMaskRegExp,
    stringMaskToArray,
  };
}
