import type { Card, Column, Item } from "./api";

export const columns = ["todo", "doing", "done"] as const;
export const names = { todo: "To do", doing: "Doing", done: "Done" };
export const doingLimit = 3;

type Row<T> = Omit<T, "id"> & { id: number | string };
export type CardRow = Row<Card>;
export type ItemRow = Row<Item>;

export type Data = {
  cards: Record<Column, CardRow[]>;
  lists: Map<number, ItemRow[]>;
};

export function locate(data: Data, id: number) {
  for (const column of columns) {
    const card = data.cards[column].find(row => row.id === id);
    if (card) return { column, card };
  }
  return null;
}

// Edits operate on a private draft. Rows and item arrays are immutable between
// drafts so a rendered snapshot never changes under React.
export type Edit = (draft: Data) => void;
export function project(base: Data, edits: { edit: Edit }[]): Data {
  const { todo, doing, done } = base.cards;
  const draft = {
    cards: { todo: [...todo], doing: [...doing], done: [...done] },
    lists: new Map(base.lists)
  };
  for (const { edit } of edits) edit(draft);
  return draft;
}

function patch(data: Data, id: number, fields: Partial<Omit<Card, "id">>) {
  const found = locate(data, id);
  if (!found) return;
  const rows = data.cards[found.column];
  rows[rows.indexOf(found.card)] = { ...found.card, ...fields };
}

export function setChecklist(data: Data, id: number, rows: ItemRow[]) {
  data.lists.set(id, rows);
  patch(data, id, { done: rows.filter(item => item.done).length, total: rows.length });
}

export function setTitle(id: number, title: string): Edit {
  return draft => patch(draft, id, { title });
}

export function setDone(card: number, id: number, done: boolean): Edit {
  return draft => {
    const rows = draft.lists.get(card);
    if (rows) setChecklist(draft, card, rows.map(item => item.id === id ? { ...item, done } : item));
  };
}

export function appendItem(card: number, row: ItemRow): Edit {
  return draft => setChecklist(draft, card, [...(draft.lists.get(card) ?? []), row]);
}

export function appendCard(row: CardRow): Edit {
  return draft => draft.cards.todo.push(row);
}

export function removeCard(id: number): Edit {
  return draft => {
    for (const column of columns) {
      draft.cards[column] = draft.cards[column].filter(row => row.id !== id);
    }
    draft.lists.delete(id);
  };
}

export function place(id: number, column: Column, index: number): Edit {
  return draft => {
    const found = locate(draft, id);
    if (!found) return;
    const source = draft.cards[found.column];
    const target = draft.cards[column];
    // A declined outbound move may have reclaimed an optimistic vacancy.
    if (source !== target && column === "doing" && target.length >= doingLimit) return;
    source.splice(source.indexOf(found.card), 1);
    target.splice(index, 0, found.card);
  };
}
