// The tracker's backend: a real HTTP server over in-memory data, the way a small team's issue tracker answers.
//
//   POST /api/login {name}            a session cookie (`sid`); unknown names are 401
//   POST /api/logout
//   GET  /api/me                      the signed-in user, their role per project and their projects; 401 without a session
//   GET  /api/projects                the projects the user can see
//   GET  /api/projects/:p/issues      ?q= (title contains) &status= (open|doing|done) &page= (1-based, 5 a page)
//   GET  /api/issues/:id
//   POST /api/projects/:p/issues      {id, title}: a member or an admin; 422 for an empty title
//   PATCH /api/issues/:id             {title?, status?, version?}: a member or an admin; with `version`, 409 when the
//                                     issue has changed since that version (a stale save)
//   POST /api/issues/:id/move         {before}: the issue moves before `before` (null: last); a member or an admin;
//                                     422 unless `before` is null or another issue of the same project
//   GET  /api/events?project=p        server-sent events: `{"project","id"}` after each write to the project; 403 unless
//                                     the session's user is in the project. Signing out ends that session's streams.
//
// A viewer's write is 403, a project the user is not in is 403, a missing issue 404. An issue id (in a path, a proposed
// id, `before`) is a positive safe integer written in decimal; anything else names no issue (404 in a path, 422 in a
// body). Each answer is JSON; an error is `{ error, message }` with its status.
//
// Test controls (only when `test` is set): `hold(match)` keeps every API reply whose request line contains `match` (or,
// for a RegExp, matches it)
// until `release(match, { fail })`; `log` lists the request lines in arrival order (kept only under test: a server for
// people keeps no request log); `write(...)` changes an issue as another user would, and notifies the event streams;
// `sessions()` and `streams()` count what is open; `bind(sid, name)` restores a session.
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";

const PAGE = 5;
const STATUSES = ["open", "doing", "done"];

export function seed() {
  const users = {
    alice: { name: "alice", roles: { core: "admin", web: "admin" } },
    bob: { name: "bob", roles: { core: "member", web: "viewer" } },
    carol: { name: "carol", roles: { core: "viewer" } },
  };
  const projects = [{ id: "core", name: "Core" }, { id: "web", name: "Web" }];
  const words = ["login", "search", "export", "billing", "avatar", "upload", "invite", "theme", "bug", "cache", "email", "audit"];
  const issues = [];
  let id = 0;
  for (const p of ["core", "web"]) {
    const n = p === "core" ? 12 : 3;
    for (let i = 0; i < n; i++) {
      id++;
      issues.push({ id, project: p, title: `${words[i % words.length]} ${p === "core" ? "fails" : "is slow"}`, status: STATUSES[i % 3], rank: i, version: 1 });
    }
  }
  return { users, projects, issues, next: id + 1 };
}

export function startBackend({ port = 0, test = false, page } = {}) {
  let db = seed();
  const sessions = new Map();
  const streams = new Set();
  const holds = [];       // { match, waiting: [resolve] }
  const log = [];         // only under test
  const attempts = [];    // event-stream requests (`user project status`), only under test

  const send = (res, status, body, headers = {}) => {
    res.writeHead(status, { "content-type": "application/json", ...headers });
    res.end(JSON.stringify(body));
  };
  const fail = (res, status, error, message) => send(res, status, { error, message });
  const profile = user => ({ ...user, projects: db.projects.filter(p => user.roles[p.id]).map(p => ({ ...p, role: user.roles[p.id] })) });
  const sidOf = req => /(?:^|;\s*)sid=([^;]+)/.exec(req.headers.cookie ?? "")?.[1];
  const userOf = req => {
    const sid = sidOf(req);
    return sid ? db.users[sessions.get(sid)] : undefined;
  };
  // an issue id: a positive safe integer, from a path segment ("12") or a JSON body (12); anything else is undefined
  const idOf = value => {
    if (typeof value === "string") return /^[1-9][0-9]*$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : undefined;
    return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;
  };
  const body = req => new Promise(resolve => {
    let s = "";
    req.on("data", c => { s += c; });
    req.on("end", () => { try { resolve(s ? JSON.parse(s) : {}); } catch { resolve({}); } });
  });
  const notify = (project, id) => {
    for (const s of streams) if (s.project === project) s.res.write(`data: ${JSON.stringify({ project, id })}\n\n`);
  };
  const ordered = project => db.issues.filter(i => i.project === project).sort((a, b) => a.rank - b.rank);
  const publicIssue = i => ({ id: i.id, project: i.project, title: i.title, status: i.status, version: i.version });

  // the hold gate: a reply waits while a hold matches its request line
  const gate = async line => {
    const h = holds.find(h => typeof h.match === "string" ? line.includes(h.match) : h.match.test(line));
    if (!h) return undefined;
    return new Promise(resolve => h.waiting.push(resolve));
  };

  async function api(req, res, url) {
    const line = `${req.method} ${url.pathname}${url.search}`;
    if (test) log.push(line);
    const me = userOf(req);
    const parts = url.pathname.split("/").filter(Boolean).slice(1);   // after "api"
    const input = req.method === "GET" ? {} : await body(req);
    const outcome = await gate(line);
    if (outcome?.fail) return fail(res, 500, "ServerError", "the server failed");
    if (parts[0] === "login" && req.method === "POST") {
      const user = db.users[input.name];
      if (!user) return fail(res, 401, "Unauthorized", "no such user");
      const sid = randomUUID();
      sessions.set(sid, user.name);
      return send(res, 200, profile(user), { "set-cookie": `sid=${sid}; Path=/; HttpOnly; SameSite=Lax` });
    }
    if (parts[0] === "logout" && req.method === "POST") {
      // the session ends here, with its event streams
      const sid = sidOf(req);
      if (sid) {
        sessions.delete(sid);
        for (const s of streams) if (s.sid === sid) { streams.delete(s); s.res.end(); }
      }
      return send(res, 200, {}, { "set-cookie": "sid=; Path=/; Max-Age=0" });
    }
    if (!me) return fail(res, 401, "Unauthorized", "sign in first");
    if (parts[0] === "me") return send(res, 200, profile(me));
    if (parts[0] === "projects" && parts.length === 1) return send(res, 200, db.projects.filter(p => me.roles[p.id]).map(p => ({ ...p, role: me.roles[p.id] })));
    const roleIn = project => me.roles[project];
    const writes = project => roleIn(project) === "member" || roleIn(project) === "admin";
    if (parts[0] === "projects" && parts[2] === "issues") {
      const project = parts[1];
      if (!roleIn(project)) return fail(res, 403, "Forbidden", `you are not in ${project}`);
      if (req.method === "GET") {
        const q = (url.searchParams.get("q") ?? "").toLowerCase();
        const status = url.searchParams.get("status") ?? "";
        const page = Math.max(1, Number(url.searchParams.get("page") ?? 1));
        const all = ordered(project).filter(i => (!q || i.title.toLowerCase().includes(q)) && (!status || i.status === status));
        const pages = Math.max(1, Math.ceil(all.length / PAGE));
        return send(res, 200, { items: all.slice((page - 1) * PAGE, page * PAGE).map(publicIssue), total: all.length, page, pages });
      }
      if (req.method === "POST") {
        if (!writes(project)) return fail(res, 403, "Forbidden", `${me.name} can only read ${project}`);
        const title = String(input.title ?? "").trim();
        if (!title) return fail(res, 422, "Invalid", "a title is required");
        if (input.id != null && (typeof input.id !== "number" || idOf(input.id) === undefined)) return fail(res, 422, "Invalid", "an issue id is a positive whole number");
        const proposed = typeof input.id === "number" ? idOf(input.id) : undefined;
        const id = proposed !== undefined && !db.issues.some(i => i.id === proposed) ? proposed : db.next++;
        db.next = Math.max(db.next, id + 1);
        const issue = { id, project, title, status: "open", rank: -1 - db.issues.length, version: 1 };
        db.issues.push(issue);
        notify(project, id);
        return send(res, 201, publicIssue(issue));
      }
    }
    if (parts[0] === "issues") {
      const wanted = idOf(parts[1] ?? "");
      const issue = wanted === undefined ? undefined : db.issues.find(i => i.id === wanted);
      if (!issue) return fail(res, 404, "NotFound", wanted === undefined ? "no such issue" : `no issue ${wanted}`);
      if (!roleIn(issue.project)) return fail(res, 403, "Forbidden", `you are not in ${issue.project}`);
      if (req.method === "GET" && parts.length === 2) return send(res, 200, publicIssue(issue));
      if (!writes(issue.project)) return fail(res, 403, "Forbidden", `${me.name} can only read ${issue.project}`);
      if (req.method === "PATCH") {
        if (input.title !== undefined && !String(input.title).trim()) return fail(res, 422, "Invalid", "a title is required");
        if (input.status !== undefined && !STATUSES.includes(input.status)) return fail(res, 422, "Invalid", "no such status");
        if (input.version !== undefined && !Number.isSafeInteger(input.version)) return fail(res, 422, "Invalid", "a version is a whole number");
        if (input.version !== undefined && input.version !== issue.version) return fail(res, 409, "Conflict", `#${issue.id} changed since you opened it; the page shows it now`);
        if (input.title !== undefined) issue.title = String(input.title).trim();
        if (input.status !== undefined) issue.status = input.status;
        issue.version++;
        notify(issue.project, issue.id);
        return send(res, 200, publicIssue(issue));
      }
      if (req.method === "POST" && parts[2] === "move") {
        const list = ordered(issue.project).filter(i => i !== issue);
        let at = list.length;
        if (input.before != null) {
          const before = typeof input.before === "number" ? idOf(input.before) : undefined;
          at = before === undefined ? -1 : list.findIndex(i => i.id === before);
          if (at < 0) return fail(res, 422, "Invalid", `#${issue.id} cannot move before ${JSON.stringify(input.before)}: not another issue of ${issue.project}`);
        }
        list.splice(at, 0, issue);
        list.forEach((i, n) => { i.rank = n; });
        issue.version++;
        notify(issue.project, issue.id);
        return send(res, 200, publicIssue(issue));
      }
    }
    return fail(res, 404, "NotFound", "no such route");
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    try {
      if (url.pathname === "/api/events") {
        const me = userOf(req);
        const project = url.searchParams.get("project") ?? "";
        const allowed = !!me && !!me.roles[project];
        if (test) attempts.push(`${me?.name ?? "anonymous"} ${project} ${allowed ? 200 : 403}`);
        if (!allowed) { res.writeHead(403); return res.end(); }
        res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
        res.write(": open\n\n");
        const s = { project, res, sid: sidOf(req) };
        streams.add(s);
        req.on("close", () => streams.delete(s));
        res.on("error", () => streams.delete(s));
        return;
      }
      if (url.pathname.startsWith("/api/")) return await api(req, res, url);
      if (page) return await page(req, res, url);
      res.writeHead(404); res.end();
    } catch (e) {
      if (!res.headersSent) fail(res, 500, "ServerError", String(e?.message ?? e));
    }
  });

  return new Promise(resolve => server.listen(port, "127.0.0.1", () => {
    const origin = `http://127.0.0.1:${server.address().port}`;
    const controls = {
      origin,
      log,
      reset() { db = seed(); log.length = 0; attempts.length = 0; for (const h of holds.splice(0)) for (const w of h.waiting) w(); },
      sessions: () => sessions.size,
      // binds a session id to a user again (the probes sign out, which ends the session the next load starts with)
      bind(sid, name) { sessions.set(sid, name); },
      streams: () => streams.size,
      attempts,
      hold(match) { holds.push({ match, waiting: [] }); },
      waiting(match) { return holds.filter(h => h.match === match).reduce((n, h) => n + h.waiting.length, 0); },
      release(match, { fail = false } = {}) {
        const i = holds.findIndex(h => h.match === match);
        if (i < 0) return 0;
        const [h] = holds.splice(i, 1);
        for (const w of h.waiting) w({ fail });
        return h.waiting.length;
      },
      write(id, change) {
        const issue = db.issues.find(i => i.id === id);
        Object.assign(issue, change);
        issue.version++;
        notify(issue.project, issue.id);
      },
      issue: id => db.issues.find(i => i.id === id),
      close: () => new Promise(done => { for (const s of streams) s.res.end(); streams.clear(); sessions.clear(); server.closeAllConnections?.(); server.close(() => done()); }),
    };
    resolve(test ? controls : { origin, close: controls.close });
  }));
}
