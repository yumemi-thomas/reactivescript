// The app's own JS: an in-memory backend with latency (the same module in the browser and on the server), and the
// query client the app makes per mount. `globalThis.__backend` lets the benchmark's driver look at what was asked.
import { QueryClient } from "@tanstack/solid-query";

const seed = () => [
  { id: 1, title: "milk", done: false, tag: "home" },
  { id: 2, title: "eggs", done: true, tag: "home" },
  { id: 3, title: "report", done: false, tag: "work" },
];
const db = globalThis.__backend ??= { todos: seed(), fetches: [], writes: [], fail: new Set(), delay: 30 };
const wait = ms => new Promise(r => setTimeout(r, ms));
export class NotFound extends Error { constructor(id) { super(`no todo ${id}`); this.name = "NotFound"; this.id = id; } }
export class Refused extends Error { constructor(msg) { super(msg); this.name = "Refused"; } }

export async function fetchTodos(tag) {
  db.fetches.push(`todos:${tag}`);
  await wait(30);
  if (db.fail.has("list")) throw new Error("list unavailable");
  return db.todos.filter(t => tag === "all" || t.tag === tag).map(t => ({ ...t }));
}
export async function fetchTodo(id) {
  db.fetches.push(`todo:${id}`);
  await wait(30);
  const t = db.todos.find(t => t.id === id);
  if (!t) throw new NotFound(id);
  return { ...t };
}
export async function addTodo(input) {
  await wait(db.addDelay ?? 30);
  if (!input.title.trim()) throw new Refused("a title is required");
  const t = { id: Math.max(0, ...db.todos.map(t => t.id)) + 1, title: input.title, done: false, tag: input.tag };
  db.todos.push(t); db.writes.push(`add:${t.id}`);
  return { ...t };
}
export async function renameTodo(input) {
  await wait(db.delay);
  const t = db.todos.find(t => t.id === input.id);
  if (!t) throw new NotFound(input.id);
  if (db.fail.has("rename")) throw new Refused("the server refused the rename");
  t.title = input.title; db.writes.push(`rename:${t.id}`);
  return { ...t };
}
export async function toggleTodo(id) {
  await wait(30);
  const t = db.todos.find(t => t.id === id);
  if (!t) throw new NotFound(id);
  t.done = !t.done; db.writes.push(`toggle:${id}`);
  return { ...t };
}
export function makeClient() {
  return new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } });
}
/** A shared client for the whole module: what a server must not have (one cache for every request). */
export const sharedClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } });
/** Logs a line where the benchmark's driver can read it. */
export function track(line) { (globalThis.__log ??= []).push(line); }
/** Whether the page runs in a browser (false while the server renders). */
export function inBrowser() { return typeof document !== "undefined"; }
/** The local time, as a label: differs between the server's render and the browser's. */
export function clockLabel() { return new Date().toISOString(); }
