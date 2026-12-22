// Stands for a database. It is imported by `import server`, so no line of it reaches the browser.
const wait = ms => new Promise(r => setTimeout(r, ms));
const people = ["ana", "bo", "cy"];
const threads = Array.from({ length: 12 }, (_, i) => ({
  id: i + 1, subject: `Question ${i + 1}`, status: i % 3 ? "open" : "closed", assignee: i % 4 ? "ana" : null,
  messages: [{ id: 1, from: "customer", text: `Hello ${i + 1}` }],
}));
const at = id => threads.find(t => t.id === id);

export class Closed extends Error { constructor(by) { super(`closed by ${by}`); this.by = by; } }

export async function listThreads(status, search) {
  await wait(60);
  return threads.filter(t => (status === "all" || t.status === status) && t.subject.toLowerCase().includes(search.toLowerCase()))
    .map(({ messages, ...t }) => ({ ...t, count: messages.length }));
}
export async function readThread(id) { await wait(60); return structuredClone(at(id) ?? null); }
export async function countOpen() { await wait(40); return threads.filter(t => t.status === "open").length; }
export async function listPeople() { return people; }
export async function insertMessage(id, text) {
  await wait(80);
  if (at(id).status === "closed") throw new Closed("bo");
  const m = { id: at(id).messages.length + 1, from: "me", text };
  at(id).messages.push(m);
  return m;
}
export async function updateStatus(id, status) { await wait(80); at(id).status = status; }
export async function updateAssignee(id, who) { await wait(80); at(id).assignee = who; }
