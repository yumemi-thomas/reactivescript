// A fake backend shared by the server and the browser. Every answer is delayed; the controls live on globalThis so the
// driver can make the quote fail, slow down one view log, or count what reached the "server".
const g = globalThis;
g.__api ??= { quoteFails: 0, quoteN: 0, likes: 0, views: [], slowView: 0 };
const st = g.__api;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const posts = { 1: "First post", 2: "Second post" };
export class Missing extends Error { constructor(id) { super(`no post ${id}`); this.name = "Missing"; this.id = id; } }
export async function loadPost(id) { await wait(60); if (!posts[id]) throw new Missing(id); return { id, title: posts[id] }; }
export async function loadQuote() { await wait(60); st.quoteN++; if (st.quoteFails > 0) { st.quoteFails--; throw new Error("quote service down"); } return `quote #${st.quoteN}`; }
export async function saveLike(id) { await wait(120); st.likes++; return st.likes; }
export async function logView(id) { const ms = st.slowView === id ? 400 : 50; await wait(ms); st.views.push(id); return id * 100; }
