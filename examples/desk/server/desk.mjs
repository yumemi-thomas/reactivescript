// The desk's server: tickets and comments in memory, over HTTP, with a delay. `POST /api/_fail {"match":"PATCH /api/tickets/1"}`
// makes the next request that starts so fail with 503; `POST /api/_delay {"match":…,"ms":…}` slows the ones that do.
const STATUSES = ["open", "waiting", "closed"], PEOPLE = ["ana", "ben", "chi"];
const SUBJECTS = ["Printer on floor 2 jams", "Cannot reset my password", "Invoice shows the wrong total", "Laptop does not wake", "Badge refused at the gate", "VPN drops every hour"];

export function createDesk({ delay = 0, count = 23 } = {}) {
  let nextId = count + 1, nextComment = 1, fail = [], slow = [];
  const tickets = Array.from({ length: count }, (_, i) => ({ id: i + 1, title: `${SUBJECTS[i % SUBJECTS.length]} (${i + 1})`, body: `Reported by desk ${i % 7}.`, status: STATUSES[i % 3], assignee: i % 4 === 3 ? null : PEOPLE[i % 3], comments: 0 }));
  const comments = [];
  const say = (ticketId, author, text) => { const c = { id: nextComment++, ticketId, author, text }; comments.push(c); tickets.find(t => t.id === ticketId).comments++; return c; };
  say(1, "ana", "Which tray?"); say(1, "ben", "The lower one."); say(2, "chi", "Reset link sent.");
  const log = [];

  const answer = (method, url, body) => {
    const p = url.pathname.split("/").slice(2);
    if (p[0] === "people") return [200, PEOPLE];
    if (p[0] === "summary") return [200, Object.fromEntries(STATUSES.map(s => [s, tickets.filter(t => t.status === s).length]))];
    if (p[0] !== "tickets") return [404, { message: "no such page" }];
    if (p.length === 1 && method === "GET") {
      const q = (url.searchParams.get("q") ?? "").toLowerCase(), status = url.searchParams.get("status"), size = Number(url.searchParams.get("size") ?? 10), page = Number(url.searchParams.get("page") ?? 1);
      const found = tickets.filter(t => (!status || t.status === status) && t.title.toLowerCase().includes(q));
      return [200, { rows: found.slice((page - 1) * size, page * size), total: found.length }];
    }
    if (p.length === 1 && method === "POST") {
      const errors = {};
      if (!body.title?.trim()) errors.title = "A title is required";
      else if (tickets.some(t => t.title === body.title.trim())) errors.title = "There is a ticket with this title";
      if (Object.keys(errors).length) return [422, { message: "Not saved", errors }];
      const t = { id: nextId++, title: body.title.trim(), body: body.body ?? "", status: "open", assignee: body.assignee || null, comments: 0 };
      tickets.unshift(t); return [201, t];
    }
    const t = tickets.find(x => x.id === Number(p[1]));
    if (!t) return [404, { message: `There is no ticket ${p[1]}` }];
    if (p[2] === "comments") {
      if (method === "GET") return [200, comments.filter(c => c.ticketId === t.id)];
      if (!body.text?.trim()) return [422, { message: "Write something first" }];
      return [201, say(t.id, body.author || "you", body.text.trim())];
    }
    if (method === "PATCH") {
      if (body.title !== undefined && !body.title.trim()) return [422, { message: "A title is required" }];
      Object.assign(t, body); return [200, t];
    }
    if (method === "DELETE") { tickets.splice(tickets.indexOf(t), 1); return [200, { id: t.id }]; }
    return [200, t];
  };

  const handle = async (req, res, next) => {
    if (!req.url.startsWith("/api/")) return next ? next() : (res.statusCode = 404, res.end());
    let text = ""; for await (const c of req) text += c;
    const body = text ? JSON.parse(text) : {}, line = `${req.method} ${req.url}`;
    const send = (code, v) => { res.statusCode = code; res.setHeader("content-type", "application/json"); res.end(JSON.stringify(v)); };
    if (req.url === "/api/_fail") { fail.push(body.match); return send(200, {}); }
    if (req.url === "/api/_delay") { slow = slow.filter(s => s.match !== body.match); if (body.ms) slow.push(body); return send(200, {}); }
    if (req.url === "/api/_log") return send(200, log.splice(0));
    log.push(line);
    await new Promise(r => setTimeout(r, slow.find(s => line.startsWith(s.match))?.ms ?? delay));
    const f = fail.findIndex(m => line.startsWith(m));
    if (f >= 0) { fail.splice(f, 1); return send(503, { message: "The desk is not answering" }); }
    const [code, v] = answer(req.method, new URL(req.url, "http://desk"), body);
    send(code, structuredClone(v));
  };
  return { handle, tickets, comments };
}
