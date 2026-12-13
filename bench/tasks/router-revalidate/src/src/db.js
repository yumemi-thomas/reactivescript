// A server-only database, in memory, that counts how often each list and row is read: what the page shows is what the
// server answered last, and the counts say whether a revalidation asked it again.
export class NotFound extends Error { constructor(id) { super(`no person ${id}`); this.name = "NotFound"; this.id = id; } }
const people = { 1: { id: "1", name: "Ann", rank: 1 }, 2: { id: "2", name: "Bo", rank: 1 } };
const reads = { list: 0, row: 0 };
const later = () => new Promise(r => setTimeout(r, 10));
export async function dbPeople() { await later(); reads.list += 1; return { people: Object.values(people).map(p => ({ ...p })), reads: reads.list }; }
export async function dbPerson(id) { await later(); const p = people[id]; if (!p) throw new NotFound(id); reads.row += 1; return { ...p, reads: reads.row }; }
export async function dbPromote(id) { await later(); const p = people[id]; if (!p) throw new NotFound(id); p.rank += 1; return p.rank; }
