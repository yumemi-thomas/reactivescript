import { createEffect, createSignal, onCleanup } from "solid-js";
import { isServer } from "@solidjs/web";

export function connect({ INTERNAL_OPTIONS, getParent, getRangeArgs, getRangePos }) {
  const getTextNodes = (startNode) => {
    const textNodes = [];
    const walkNodes = (node) => {
      node instanceof Text && textNodes.push(node);
      node.firstChild && walkNodes(node.firstChild);
      node.nextSibling && walkNodes(node.nextSibling);
    };
    walkNodes(startNode);
    return textNodes;
  };
  const createSelection = () => {
    if (isServer) {
      // the effect a browser makes takes a hydration id; the server makes one too, or every later key misses
      createEffect(() => {}, () => {});
      return [
        () => [null, NaN, NaN],
        (sel) => (typeof sel === "function" ? sel([null, NaN, NaN]) : sel),
      ];
    }
    const [getSelection, setSelection] = createSignal([null, NaN, NaN], INTERNAL_OPTIONS);
    const [selected, setSelected] = createSignal([null, NaN, NaN], INTERNAL_OPTIONS);
    const selectionHandler = () => {
      const active = document.activeElement;
      if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) {
        return setSelection([active, active.selectionStart ?? NaN, active.selectionEnd ?? NaN]);
      }
      const selection = window.getSelection();
      if (!selection?.rangeCount) {
        return setSelection([null, NaN, NaN]);
      }
      const range = selection.getRangeAt(0);
      const parent = getParent(range.commonAncestorContainer);
      if (!parent) {
        return setSelection([null, NaN, NaN]);
      }
      const texts = getTextNodes(parent);
      const startPosition = getRangePos(range.startContainer, range.startOffset, texts);
      const endPosition = range.collapsed
        ? startPosition
        : getRangePos(range.endContainer, range.endOffset, texts);
      setSelection([parent, startPosition, endPosition]);
    };
    selectionHandler();
    document.addEventListener("selectionchange", selectionHandler);
    document.addEventListener("click", selectionHandler);
    document.addEventListener("keyup", selectionHandler);
    onCleanup(() => {
      document.removeEventListener("selectionchange", selectionHandler);
      document.removeEventListener("click", selectionHandler);
      document.removeEventListener("keyup", selectionHandler);
    });
    createEffect(
      () => selected(),
      ([node, start, end]) => {
        const selection = window.getSelection();
        if (node === null) {
          selection?.rangeCount && selection.removeAllRanges();
        } else if (node instanceof HTMLInputElement || node instanceof HTMLTextAreaElement) {
          document.activeElement !== node && node.focus();
          node.setSelectionRange(start, end);
        } else {
          selection?.removeAllRanges();
          const range = document.createRange();
          const texts = getTextNodes(node);
          const [startNode, startPos] = getRangeArgs(start, texts);
          const [endNode, endPos] = start === end ? [startNode, startPos] : getRangeArgs(end, texts);
          if (startNode && endNode && startPos !== -1 && endPos !== -1) {
            range.setStart(startNode, startPos);
            range.setEnd(endNode, endPos);
            selection?.addRange(range);
          }
        }
      },
    );
    return [getSelection, setSelected];
  };
  return {
    createSelection,
    getTextNodes,
  };
}
