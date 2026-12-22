// One re-ask of everything the board shows: the columns and the checklists, together or not at all.
import { fetchCards, fetchChecklist } from "./api.js";

export async function reread(columns, cards) {
  const [rows, lists] = await Promise.all([
    Promise.all(columns.map(column => fetchCards(column))),
    Promise.all(cards.map(card => fetchChecklist(card))),
  ]);
  return {
    columns: columns.map((column, i) => ({ column, rows: rows[i] })),
    lists: cards.map((card, i) => ({ card, items: lists[i] })),
  };
}
