// The app's own JS: an in-memory directory with latency, a session, and a log the benchmark's driver reads.
const seed = () => [
  { id: "1", name: "Ann", role: "engineer" },
  { id: "2", name: "Bo", role: "designer" },
  { id: "3", name: "Cy", role: "manager" },
  { id: "4", name: "Di", role: "engineer" },
];
const db = globalThis.__dir ??= { people: seed(), user: null, asked: [], saved: [], delay: 30, listeners: 0 };
const wait = ms => new Promise(r => setTimeout(r, ms));
export class NotFound extends Error { constructor(id) { super(`no person ${id}`); this.name = "NotFound"; } }
export class Denied extends Error { constructor() { super("sign in first"); this.name = "Denied"; } }
export async function fetchPeople(q) {
  db.asked.push(`people:${q}`);
  await wait(30);
  return db.people.filter(p => !q || p.name.toLowerCase().includes(q.toLowerCase())).map(p => ({ ...p }));
}
export async function fetchPerson(id) {
  db.asked.push(`person:${id}`);
  await wait(db.delay);
  const p = db.people.find(p => p.id === id);
  if (!p) throw new NotFound(id);
  return { ...p };
}
export async function savePerson(input) {
  await wait(db.delay);
  const p = db.people.find(p => p.id === input.id);
  if (!p) throw new NotFound(input.id);
  if (db.failSave) throw new Error("the server refused the save");
  p.name = input.name; db.saved.push(input.id);
  return { ...p };
}
export function currentUser() { return db.user; }
export async function signIn(name) { await wait(20); db.user = name; return name; }
export function signOut() { db.user = null; }
export function track(line) { (globalThis.__log ??= []).push(line); }
/** Calls `run` on every popstate (a back or forward); answers the function that stops it. */
export function onHistory(run) { db.listeners++; const f = () => run(); window.addEventListener("popstate", f); return () => { db.listeners--; window.removeEventListener("popstate", f); }; }
