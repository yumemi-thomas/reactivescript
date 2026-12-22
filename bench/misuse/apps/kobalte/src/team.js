// The app's own JS: a team behind a fake server with latency; the benchmark's driver reads `globalThis.__team`.
const seed = () => ({ members: [{ id: 1, name: "Ann", role: "admin" }, { id: 2, name: "Bo", role: "editor" }], settings: { notify: true } });
const db = globalThis.__team ??= { ...seed(), saves: [], fetches: 0, delay: 40, failSettings: false };
const wait = ms => new Promise(r => setTimeout(r, ms));
export class Refused extends Error { constructor(m) { super(m); this.name = "Refused"; } }
export async function fetchMembers() { db.fetches++; await wait(30); return structuredClone(db.members); }
export async function saveMember(id, patch) {
  await wait(db.delay);
  if (!patch.name || !patch.name.trim()) throw new Refused("a member needs a name");
  const m = db.members.find(m => m.id === id);
  if (!m) throw new Refused(`no member ${id}`);
  Object.assign(m, patch); db.saves.push({ id, patch: structuredClone(patch) });
  return structuredClone(m);
}
export async function fetchSettings() { await wait(30); return structuredClone(db.settings); }
export async function saveSettings(next) {
  await wait(db.delay);
  if (db.failSettings) { db.failSettings = false; throw new Error("settings not saved"); }
  db.settings = structuredClone(next); db.saves.push({ settings: structuredClone(next) });
  return structuredClone(next);
}
/** The roles a member can have, as option objects (a module constant the app must not mutate). */
export const roles = [{ id: "admin", label: "Admin" }, { id: "editor", label: "Editor" }, { id: "viewer", label: "Viewer" }];
export function roleOf(id) { return roles.find(r => r.id === id) ?? null; }
