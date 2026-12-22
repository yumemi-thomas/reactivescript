import { $TRACK, createMemo, createSignal, runWithOwner } from "solid-js";
import { createOwner } from "solid-js/internal";

export function connect({ isDev, trackRows, trackIndexes }) {
  function List(props) {
    const options =
      "fallback" in props
        ? { keyed: props.keyed, recycle: props.recycle, fallback: () => props.fallback }
        : { keyed: props.keyed, recycle: props.recycle };
    if (isDev) options.name = "<List>";
    return listArray(() => props.each, props.children, options);
  }
  function listArray(list, map, options) {
    const keyFn = typeof options?.keyed === "function" ? options.keyed : undefined;
    const indexes = map.length > 1;
    const data = {
      _owner: createOwner(),
      _len: 0,
      _list: list,
      _items: [],
      _map: map,
      _mappings: [],
      _nodes: [],
      _key: keyFn,
      _rows: trackRows(keyFn, options) ? [] : undefined,
      _indexes: trackIndexes(indexes, options) ? [] : undefined,
      _unkeyed: options?.keyed === false,
      _recycle: options?.recycle,
      _fallback: options?.fallback,
    };
    const node = createMemo(updateKeyedMap.bind(data));
    return () => node();
  }
  const pureOptions = { ownedWrite: true };
  function updateKeyedMap() {
    const newItems = this._list() || [],
      newLen = newItems.length;
    newItems[$TRACK];
    runWithOwner(this._owner, () => {
      let i,
        j,
        mapper = this._rows
          ? this._unkeyed
            ? () => {
                this._rows[j] = createSignal(() => newItems[j], pureOptions);
                return this._map(this._rows[j][0], j);
              }
            : () => {
                this._rows[j] = createSignal(() => newItems[j], pureOptions);
                this._indexes && (this._indexes[j] = createSignal(j, pureOptions));
                return this._map(this._rows[j][0], this._indexes ? this._indexes[j][0] : undefined);
              }
          : this._indexes
            ? () => {
                const item = newItems[j];
                this._indexes[j] = createSignal(j, pureOptions);
                return this._map(item, this._indexes[j][0]);
              }
            : () => {
                const item = newItems[j];
                return this._map(item);
              };
      if (newLen === 0) {
        if (this._len !== 0) {
          this._owner.dispose(false);
          this._nodes = [];
          this._items = [];
          this._mappings = [];
          this._len = 0;
          this._rows && (this._rows = []);
          this._indexes && (this._indexes = []);
        }
        if (this._fallback && !this._mappings[0]) {
          this._mappings[0] = runWithOwner((this._nodes[0] = createOwner()), this._fallback);
        }
      } else if (this._len === 0) {
        if (this._nodes[0]) this._nodes[0].dispose();
        this._mappings = new Array(newLen);
        for (j = 0; j < newLen; j++) {
          this._items[j] = newItems[j];
          this._mappings[j] = runWithOwner((this._nodes[j] = createOwner()), mapper);
        }
        this._len = newLen;
      } else {
        let start,
          end,
          newEnd,
          item,
          key,
          newIndices,
          newIndicesNext,
          temp = new Array(newLen),
          tempNodes = new Array(newLen),
          tempRows = this._rows ? new Array(newLen) : undefined,
          tempIndexes = this._indexes ? new Array(newLen) : undefined,
          unusedIndexes = this._recycle && !this._unkeyed ? [] : undefined;
        for (
          start = 0, end = Math.min(this._len, newLen);
          start < end &&
          (this._unkeyed ||
            this._items[start] === newItems[start] ||
            (this._rows &&
              this._key !== undefined &&
              this._key(this._items[start]) === this._key(newItems[start])));
          start++
        ) {
          if (this._rows) this._rows[start][1](() => newItems[start]);
        }
        for (
          end = this._len - 1, newEnd = newLen - 1;
          end >= start &&
          newEnd >= start &&
          (this._unkeyed ||
            this._items[end] === newItems[newEnd] ||
            (this._rows &&
              this._key !== undefined &&
              this._key(this._items[start]) === this._key(newItems[start])));
          end--, newEnd--
        ) {
          temp[newEnd] = this._mappings[end];
          tempNodes[newEnd] = this._nodes[end];
          tempRows && (tempRows[newEnd] = this._rows[end]);
          tempIndexes && (tempIndexes[newEnd] = this._indexes[end]);
        }
        newIndices = new Map();
        newIndicesNext = new Array(newEnd + 1);
        for (j = newEnd; j >= start; j--) {
          item = newItems[j];
          key = this._key ? this._key(item) : item;
          i = newIndices.get(key);
          newIndicesNext[j] = i === undefined ? -1 : i;
          newIndices.set(key, j);
        }
        for (i = start; i <= end; i++) {
          item = this._items[i];
          key = this._key ? this._key(item) : item;
          j = newIndices.get(key);
          if (j !== undefined && j !== -1) {
            temp[j] = this._mappings[i];
            tempNodes[j] = this._nodes[i];
            tempRows && (tempRows[j] = this._rows[i]);
            tempIndexes && (tempIndexes[j] = this._indexes[i]);
            j = newIndicesNext[j];
            newIndices.set(key, j);
          } else if (unusedIndexes) {
            unusedIndexes.push(i);
          } else {
            this._nodes[i].dispose();
          }
        }
        if (unusedIndexes) {
          const indexUnmatched = [];
          for (const index of unusedIndexes) {
            if (index >= temp.length || index in temp) {
              indexUnmatched.push(index);
            } else {
              temp[index] = this._mappings[index];
              tempNodes[index] = this._nodes[index];
              tempRows && (tempRows[index] = this._rows[index]);
              tempIndexes && (tempIndexes[index] = this._indexes[index]);
            }
          }
          i = 0;
          for (j = start; j < newLen && i < indexUnmatched.length; j++) {
            if (j in temp) continue;
            const index = indexUnmatched[i];
            temp[j] = this._mappings[index];
            tempNodes[j] = this._nodes[index];
            tempRows && (tempRows[j] = this._rows[index]);
            tempIndexes && (tempIndexes[j] = this._indexes[index]);
            i++;
          }
          for (; i < indexUnmatched.length; i++) {
            this._nodes[indexUnmatched[i]].dispose();
          }
        }
        for (j = start; j < newLen; j++) {
          if (j in temp) {
            this._mappings[j] = temp[j];
            this._nodes[j] = tempNodes[j];
            if (tempRows) {
              this._rows[j] = tempRows[j];
              this._rows[j][1](() => newItems[j]);
            }
            if (tempIndexes) {
              this._indexes[j] = tempIndexes[j];
              this._indexes[j][1](() => j);
            }
          } else {
            this._mappings[j] = runWithOwner((this._nodes[j] = createOwner()), mapper);
          }
        }
        this._mappings = this._mappings.slice(0, (this._len = newLen));
        this._items = newItems.slice(0);
      }
    });
    return this._mappings;
  }
  return {
    List,
    listArray,
  };
}
