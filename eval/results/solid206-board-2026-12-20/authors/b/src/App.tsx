import { useEffect, useState, useSyncExternalStore } from "react";
import type { Column } from "./api";
import Archive from "./Archive";
import { Board, type BoardView } from "./board";
import { columns, doingLimit, locate, names } from "./model";
import { styles } from "./styles";

type BoardProps = { board: Board; view: BoardView };

function Entry({ input, action, label, submit, disabled = false }: {
  input: string; action: string; label: string; submit: (text: string) => void; disabled?: boolean;
}) {
  const [text, setText] = useState("");
  return <form onSubmit={event => {
    event.preventDefault();
    if (disabled || !text.trim()) return;
    submit(text);
    setText("");
  }}>
    <input data-testid={input} aria-label={label} placeholder={label}
      disabled={disabled} value={text} onChange={event => setText(event.target.value)} />
    <button data-testid={action} disabled={disabled || !text.trim()}>{label}</button>
  </form>;
}

function Lane({ board, view, name }: BoardProps & { name: Column }) {
  const rows = view.cards[name];
  const status = view.status[name];
  const index = columns.indexOf(name);
  const left = columns[index - 1];
  const right = columns[index + 1];
  const blocked = (column: Column) => view.status[column] !== "ready"
    || (column === "doing" && view.cards.doing.length >= doingLimit);

  return <section className="lane" data-testid={"col-" + name}>
    <h2 data-testid={"head-" + name}>
      {names[name]}{status === "ready" && " (" + rows.length + ")"}
    </h2>
    {status === "loading" && <p role="status">loading</p>}
    {status instanceof Error && <>
      <p role="alert">error: {status.message}</p>
      <button data-testid={"retry-" + name} onClick={() => board.load(name)}>Retry</button>
    </>}
    {rows.map(({ id, title, done, total }, i) => {
      if (typeof id === "string") return <div key={id} className="tile pending" data-testid="card">
        {title} (adding…)
      </div>;

      return <div className="tile" key={id}>
        <button data-testid="card" className="card" aria-pressed={view.selected === id}
          onClick={() => board.select(id)}>#{id} {title} · {done}/{total}</button>
        {left && <button data-testid="left" aria-label={"Move to " + names[left]} disabled={blocked(left)}
          onClick={() => board.move(id, left, view.cards[left].length)}>←</button>}
        {right && <button data-testid="right" aria-label={"Move to " + names[right]} disabled={blocked(right)}
          onClick={() => board.move(id, right, view.cards[right].length)}>→</button>}
        {i > 0 && <button data-testid="up" aria-label="Move up"
          onClick={() => board.move(id, name, i - 1)}>↑</button>}
        {i < rows.length - 1 && <button data-testid="down" aria-label="Move down"
          onClick={() => board.move(id, name, i + 1)}>↓</button>}
      </div>;
    })}
    {name === "todo" && <Entry input="new-card" action="add-card" label="Add card"
      disabled={status !== "ready"} submit={title => board.add(title)} />}
  </section>;
}

function Detail({ board, view }: BoardProps) {
  const id = view.selected;
  if (id === null) return <p>select a card</p>;
  const found = locate(view, id);
  if (!found) return null;
  const { card, column } = found;
  const status = view.checklist;
  const { rename, item } = view.errors;
  return <>
    <div>
      <h2>#{id} {card.title}</h2>
      <p>in {names[column]}</p>
      <Entry input="title-input" action="rename" label="Rename" submit={title => board.rename(id, title)} />
      {rename !== undefined && <p role="alert">rename error: {rename}</p>}
      <button data-testid="archive" onClick={() => board.archive(id)}>Archive</button>
    </div>
    <div data-testid="checklist">
      <h3>Checklist</h3>
      {status === "loading" && <p role="status">loading checklist</p>}
      {status instanceof Error && <>
        <p role="alert">checklist error: {status.message}</p>
        <button onClick={() => board.select(id)}>Retry</button>
      </>}
      {status === "ready" && <>
        {view.lists.get(id)?.map(row => {
          const itemId = row.id;
          return <div className="list-row" key={itemId}>
            <span data-testid="item">{row.done ? "[x]" : "[ ]"} {row.text}{typeof itemId === "string" && " (adding…)"}</span>
            {typeof itemId === "number" && <button data-testid="toggle" aria-pressed={row.done}
              onClick={() => board.toggle(id, itemId, !row.done)}>Toggle</button>}
          </div>;
        })}
        <p data-testid="progress" role="status">{card.done}/{card.total} done</p>
        <Entry input="item-input" action="add-item" label="Add item" submit={text => board.addItem(id, text)} />
      </>}
      {item !== undefined && <p role="alert">item error: {item}</p>}
    </div>
  </>;
}

function BoardPage() {
  const [board] = useState(() => new Board());
  const view = useSyncExternalStore(board.subscribe, board.snapshot);
  useEffect(() => board.mount(), [board]);
  return <>
    {(["move", "add", "archive"] as const).map(kind => view.errors[kind] !== undefined &&
      <p role="alert" key={kind} data-testid={kind + "-error"}>{kind} error: {view.errors[kind]}</p>
    )}
    <div className="columns">
      {columns.map(name => <Lane key={name} board={board} view={view} name={name} />)}
    </div>
    <section className="panel detail" data-testid="detail">
      <Detail key={view.selected} view={view} board={board} />
    </section>
  </>;
}

export default function App() {
  const [archive, setArchive] = useState(false);
  return <main>
    <style>{styles}</style>
    <header>
      <h1>Sprint board</h1>
      <nav aria-label="Pages">
        <button data-testid="tab-board" aria-pressed={!archive} onClick={() => setArchive(false)}>Board</button>
        <button data-testid="tab-archive" aria-pressed={archive} onClick={() => setArchive(true)}>Archive</button>
      </nav>
    </header>
    {archive ? <Archive /> : <BoardPage />}
  </main>;
}
