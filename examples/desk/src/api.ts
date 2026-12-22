export type Status = "open" | "waiting" | "closed";
export type Ticket = { id: number; title: string; body: string; status: Status; assignee: string | null; comments: number };
export type Comment = { id: number; ticketId: number; author: string; text: string };
export type Page = { rows: Ticket[]; total: number };
export type NewTicket = { title: string; body: string; assignee: string };
export type Saved = { ok: true; ticket: Ticket } | { ok: false; errors: { title?: string } };

async function ask<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`/api/${path}`, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const answer = await res.json();
  if (!res.ok) throw Object.assign(new Error(answer.message), { errors: answer.errors });
  return answer;
}

export const fetchTickets = (q: string, status: string, page: number, size: number): Promise<Page> =>
  ask("GET", `tickets?${new URLSearchParams({ q, status, page: String(page), size: String(size) })}`);
export const fetchTicket = (id: number): Promise<Ticket> => ask("GET", `tickets/${id}`);
export const fetchComments = (id: number): Promise<Comment[]> => ask("GET", `tickets/${id}/comments`);
export const fetchSummary = (): Promise<Record<Status, number>> => ask("GET", "summary");
export const fetchPeople = (): Promise<string[]> => ask("GET", "people");

export const patchTicket = (id: number, change: Partial<Ticket>): Promise<Ticket> => ask("PATCH", `tickets/${id}`, change);
export const deleteTicket = (id: number): Promise<{ id: number }> => ask("DELETE", `tickets/${id}`);
export const postComment = (id: number, author: string, text: string): Promise<Comment> => ask("POST", `tickets/${id}/comments`, { author, text });
export async function createTicket(t: NewTicket): Promise<Saved> {
  try { return { ok: true, ticket: await ask<Ticket>("POST", "tickets", t) }; }
  catch (e) { const errors = (e as { errors?: { title?: string } }).errors; if (errors) return { ok: false, errors }; throw e; }
}
