import { createMemo, mapArray } from "solid-js";

export function connect({ asAccessor, shortest, padding }) {
  let $SET_ITEM = Symbol("set-item");
  const noopIndex = () => 0;
  const mapData = (source, track, mapHeight, mapElement, index) => {
    let orderValue = 0,
      marginValue = 0,
      columnValue = 0;
    const data = {
      source,
      order: () => (track(), orderValue),
      margin: () => (track(), marginValue),
      column: () => (track(), columnValue),
      height: asAccessor(mapHeight(source)),
      [$SET_ITEM](col, order, margin) {
        columnValue = col;
        orderValue = order;
        marginValue = margin;
      },
    };
    if (mapElement) data.element = mapElement(data, index);
    return data;
  };
  function createMasonry(options) {
    let layout;
    const { source, mapHeight, mapElement } = options,
      mapped = mapArray(source, (item, index) =>
        mapData(
          item,
          () => void layout?.(),
          mapHeight,
          mapElement,
          mapElement && mapElement.length > 1 ? index : noopIndex,
        ),
      ),
      columns = asAccessor(options.columns),
      getColumns = createMemo(() => Array.from({ length: columns() }, () => []), {
        equals: (a, b) => a.length === b.length,
      }),
      layoutMemo = (layout = createMemo(() => {
        const items = mapped(),
          columns2 = getColumns(),
          heights = new Array(columns2.length).fill(0);
        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          const col = shortest(heights);
          columns2[col].push(item);
          heights[col] += item.height();
        }
        const height = Math.max(...heights);
        for (let colIndex = 0, order = 0; colIndex < columns2.length; colIndex++) {
          const col = columns2[colIndex];
          for (let i = 0; i < col.length; i++, order++)
            col[i][$SET_ITEM](colIndex, order, padding(i, col.length, height, heights[colIndex]));
          col.length = 0;
        }
        return height;
      })),
      result = mapElement ? createMemo(() => mapped().map((i) => i.element)) : mapped;
    result.height = layoutMemo;
    return result;
  }
  return {
    createMasonry,
  };
}
