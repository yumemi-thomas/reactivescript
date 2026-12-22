import * as api from "./api";
import {
  appendCard, appendItem, columns, locate, place, project, removeCard, setChecklist,
  setDone, setTitle, type Data, type Edit
} from "./model";

type Status = "loading" | "ready" | Error;
type Action = "move" | "archive" | "rename" | "add" | "item";
type Change = { edit: Edit; list?: number; pending: boolean };
type View = Data & {
  status: Record<api.Column, Status>;
  selected: number | null;
  checklist: Status;
  errors: Partial<Record<Action, string>>;
};

// Each mount owns its reads and writes. The store publishes one snapshot for
// the columns and detail, including when several writes finish out of order.
export class Board {
  private base: Data = { cards: { todo: [], doing: [], done: [] }, lists: new Map() };
  private view: View = {
    ...project(this.base, []),
    status: { todo: "loading", doing: "loading", done: "loading" },
    selected: null,
    checklist: "loading",
    errors: {}
  };
  private listeners = new Set<() => void>();
  private live = false;
  private sequence = 0;
  private selection = 0;
  private changes: Change[] = [];
  private dirty = false;
  private dirtyLists = new Set<number>();
  private reads = new Map<number, symbol>();

  snapshot = () => this.view;

  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  mount = () => {
    this.live = true;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) columns.forEach(column => this.load(column));
    });
    return () => {
      cancelled = true;
      this.live = false;
    };
  };

  private publish(fields: Partial<View> = {}) {
    const view = { ...this.view, ...fields, ...project(this.base, this.changes) };
    if (view.selected !== null && !locate(view, view.selected)) view.selected = null;
    this.view = view;
    this.listeners.forEach(listener => listener());
  }

  async load(column: api.Column) {
    const status = (state: Status) => ({ status: { ...this.view.status, [column]: state } });
    if (this.view.status[column] !== "loading") this.publish(status("loading"));
    try {
      const rows = await api.fetchCards(column);
      if (!this.live) return;
      // Independent column loads can straddle a move on the shared board.
      const existing = new Set(columns.flatMap(key => this.base.cards[key].map(card => card.id)));
      this.base.cards[column] = rows.filter(row => !existing.has(row.id));
      this.publish(status("ready"));
    } catch (error) {
      if (this.live) this.publish(status(error as Error));
    }
  }

  select(id: number) {
    if (this.view.selected === id) {
      if (this.view.checklist instanceof Error) {
        this.publish({ checklist: "loading" });
        void this.loadChecklist(id);
      }
      return;
    }
    this.selection++;
    const editing = this.changes.some(change => change.list === id);
    this.publish({
      selected: id, checklist: editing ? "ready" : "loading",
      errors: { ...this.view.errors, item: undefined, rename: undefined }
    });
    if (editing) this.dirtyLists.add(id);
    else void this.loadChecklist(id);
  }

  private async loadChecklist(id: number, background = false) {
    const read = Symbol();
    this.reads.set(id, read);
    try {
      const rows = await api.fetchChecklist(id);
      if (!this.live || this.reads.get(id) !== read) return;
      this.reads.delete(id);
      this.dirtyLists.delete(id);
      if (!locate(this.base, id)) return;
      setChecklist(this.base, id, rows);
      this.publish(this.view.selected === id ? { checklist: "ready" } : {});
    } catch (error) {
      if (!this.live || this.reads.get(id) !== read) return;
      this.reads.delete(id);
      if (!background && this.view.selected === id) this.publish({ checklist: error as Error });
    }
  }

  // Reconcile after a batch of writes. Keep the rendered state intact until
  // all loaded columns arrive, so a cross-column move never appears twice.
  private async refresh(version: number) {
    const ready = columns.filter(column => this.view.status[column] === "ready");
    try {
      const results = await Promise.all(ready.map(column => api.fetchCards(column)));
      if (!this.live || this.sequence !== version) return;
      const cards = { ...this.base.cards };
      ready.forEach((column, i) => { cards[column] = results[i]; });
      const ids = columns.flatMap(column => cards[column].map(row => row.id));
      if (new Set(ids).size !== ids.length) return;
      this.dirty = false;
      this.base.cards = cards;
      // A visible checklist owns its summary. If a teammate edited the list,
      // replace the items and their counts together once the fresh list lands.
      const id = this.view.selected;
      if (id !== null && this.view.checklist === "ready") {
        const found = locate(this.base, id);
        const list = this.base.lists.get(id);
        if (found && list) {
          const { done, total } = found.card;
          if (total !== list.length || done !== list.filter(item => item.done).length) {
            setChecklist(this.base, id, list);
            if (!this.reads.has(id)) void this.loadChecklist(id, true);
          }
        }
      }
      this.publish();
    } catch {
      // A failed background read must not roll back an accepted edit.
      // Leave the board dirty for the next write.
    }
  }

  private async write(kind: Action, edit: Edit, send: () => Promise<Edit | void>, list?: number) {
    const selection = this.selection;
    const change = { edit, list, pending: true };
    this.changes.push(change);
    this.sequence++;
    if (list !== undefined) this.reads.delete(list);
    this.publish({ errors: { ...this.view.errors, [kind]: undefined } });

    let message: string | undefined;
    try {
      const accepted = await send();
      if (!this.live) return;
      if (accepted) change.edit = accepted;
      change.pending = false;
      this.dirty = true;
      if (list !== undefined) this.dirtyLists.add(list);
    } catch (error) {
      if (!this.live) return;
      this.changes = this.changes.filter(entry => entry !== change);
      if (kind !== "rename" && kind !== "item" || selection === this.selection) {
        message = (error as Error).message;
      }
    }

    // Replay in click order, dropping only the rejected operation. A later
    // success remains layered over an earlier write until that write settles.
    if (!this.changes.some(entry => entry.pending)) {
      this.base = project(this.base, this.changes);
      this.changes = [];
      if (this.dirty) void this.refresh(this.sequence);
      for (const card of this.dirtyLists) {
        if (!locate(this.base, card)) this.dirtyLists.delete(card);
        else if (!this.reads.has(card)) void this.loadChecklist(card, true);
      }
    }
    this.publish(message === undefined ? {} : { errors: { ...this.view.errors, [kind]: message } });
  }

  move(id: number, column: api.Column, index: number) {
    return this.write("move", place(id, column, index), async () => {
      await api.moveCard(id, column, index);
    });
  }

  archive(id: number) {
    this.selection++;
    return this.write("archive", removeCard(id), async () => {
      await api.archiveCard(id);
    });
  }

  add(title: string) {
    const counts = { done: 0, total: 0 };
    const row = { id: "card-" + this.sequence, title, ...counts };
    return this.write("add", appendCard(row), async () => {
      const result = await api.addCard("todo", title);
      return appendCard({ ...result, ...counts });
    });
  }

  rename(id: number, title: string) {
    return this.write("rename", setTitle(id, title), async () => {
      const result = await api.renameCard(id, title);
      return setTitle(id, result.title);
    });
  }

  toggle(card: number, id: number, done: boolean) {
    return this.write("item", setDone(card, id, done), async () => {
      const result = await api.toggleItem(card, id, done);
      return setDone(card, id, result.done);
    }, card);
  }

  addItem(card: number, text: string) {
    const row = { id: "item-" + this.sequence, text, done: false };
    return this.write("item", appendItem(card, row), async () => {
      return appendItem(card, await api.addItem(card, text));
    }, card);
  }
}

export type BoardView = ReturnType<Board["snapshot"]>;
