// The app's own JS: profiles behind a fake server with latency; the benchmark's driver reads `globalThis.__profiles`.
const seed = () => ({
  1: { name: "Ann", email: "ann@example.com", tags: [{ label: "admin" }, { label: "ops" }] },
  2: { name: "Bo", email: "bo@example.com", tags: [{ label: "design" }] },
});
const db = globalThis.__profiles ??= { rows: seed(), saves: [], delay: 30, failNext: false };
const wait = ms => new Promise(r => setTimeout(r, ms));
export class Taken extends Error { constructor(email) { super(`${email} is taken`); this.name = "Taken"; } }
export async function fetchProfile(id) {
  await wait(30);
  const p = db.rows[id];
  if (!p) throw new Error(`no profile ${id}`);
  return structuredClone(p);
}
export async function saveProfile(id, data) {
  await wait(db.delay);
  if (db.failNext) { db.failNext = false; throw new Error("the server is down"); }
  if (data.email === "taken@example.com") throw new Taken(data.email);
  db.rows[id] = structuredClone(data); db.saves.push({ id, data: structuredClone(data) });
  return structuredClone(data);
}
/** The number of characters of a name, counted by the JS helper (a pure computation). */
export function initials(name) { return name.split(/\s+/).filter(Boolean).map(w => w[0].toUpperCase()).join(""); }
/** A shared draft object, kept by the module (what a component must not mutate). */
export const blankProfile = { name: "", email: "", tags: [] };
