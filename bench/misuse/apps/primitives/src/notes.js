// The app's own JS: notes behind a fake server with latency, and an app-wide event bus that counts its listeners; the
// benchmark's driver reads `globalThis.__notes`.
const seed = () => Array.from({ length: 12 }, (_, i) => ({ id: i + 1, title: ["apple", "banana", "cherry", "apricot"][i % 4] + " " + (i + 1), body: `note ${i + 1}` }));
const db = globalThis.__notes ??= { notes: seed(), fetches: [], saves: [], delay: 30, conflict: false };
const wait = ms => new Promise(r => setTimeout(r, ms));
export class Conflict extends Error { constructor(m) { super(m); this.name = "Conflict"; } }
export async function fetchNotes(query, limit) {
  db.fetches.push({ query, limit });
  await wait(db.delay);
  return structuredClone(db.notes.filter(n => n.title.includes(query)).slice(0, limit));
}
export async function saveNote(id, body) {
  await wait(db.delay);
  if (db.conflict) { db.conflict = false; throw new Conflict("someone else changed this note"); }
  const n = db.notes.find(n => n.id === id);
  n.body = body; db.saves.push({ id, body });
  return structuredClone(n);
}
class Bus extends EventTarget {
  listeners = 0;
  addEventListener(...a) { this.listeners++; db.busListeners = this.listeners; super.addEventListener(...a); }
  removeEventListener(...a) { this.listeners--; db.busListeners = this.listeners; super.removeEventListener(...a); }
}
/** An app-wide event bus (the driver fires "reload" on it); it counts the listeners added and not removed. */
export const bus = new Bus();
db.fire = () => bus.dispatchEvent(new Event("reload"));
