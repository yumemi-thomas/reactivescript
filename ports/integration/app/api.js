// The tracker's data layer: an in-memory store behind promises. A browser test sets `globalThis.__latency` (ms per
// call key) to answer out of order. `globalThis.__calls` records each call of the module's functions; `__requests` each
// request that starts (the promise's executor runs: the timer, as a transport's send). While hydrating, Solid runs a
// question's compute once more to learn its inputs, with `fetch` and `Promise` mocked, and keeps the server's answer:
// that call is in `__calls`, but no request starts.
const store = [
  { id: 1, title: "Login fails on Safari", state: "open", assignee: null },
  { id: 2, title: "Typo on pricing page", state: "closed", assignee: "ana" },
  { id: 3, title: "Export hangs at 99%", state: "open", assignee: null },
];
const wait = (key, value) => {
  const ms = globalThis.__latency?.[key] ?? 0;
  (globalThis.__calls ??= []).push(key);
  return new Promise((resolve, reject) => (globalThis.__requests ??= []).push(key) && setTimeout(() => value instanceof Error ? reject(value) : resolve(structuredClone(value)), ms));
};
export const fetchIssues = filter => wait("list:" + filter, store.filter(i => filter === "all" || i.state === filter));
export const fetchIssue = id => wait("issue:" + id, store.find(i => i.id === id) ?? null);
export function saveTitle(id, title) {
  if (!title.trim()) return wait("save:" + id, new Error("a title is required"));
  const issue = store.find(i => i.id === id);
  issue.title = title;
  return wait("save:" + id, issue);
}
export function createIssue(title) {
  if (!title.trim()) return wait("create", new Error("a title is required"));
  const issue = { id: store.length + 1, title, state: "open", assignee: null };
  store.push(issue);
  return wait("create", issue);
}
// A third question over a real transport: `fetch` (a data: URL, so no server is needed). A page can count the fetches it
// sends by wrapping `window.fetch`; Solid's hydration trace replaces `fetch` with its mock while it runs.
export async function countIssues(filter) {
  (globalThis.__calls ??= []).push("count:" + filter);
  const n = store.filter(i => filter === "all" || i.state === filter).length;
  const response = await fetch("data:application/json," + encodeURIComponent(JSON.stringify({ filter, n })));
  return (await response.json()).n;
}
