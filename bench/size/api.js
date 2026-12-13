const wait = (ms) => new Promise(r => setTimeout(r, ms));
const DB = Array.from({ length: 200 }, (_, i) => ({ id: "p" + i, name: "person " + i, fav: false }));
export async function search(q) { await wait(30); return DB.filter(p => p.name.includes(q)).slice(0, 20).map(p => ({ ...p })); }
export async function setFav(id, fav) { await wait(30); const p = DB.find(p => p.id === id); if (!p) throw new Error("no " + id); p.fav = fav; return fav; }
