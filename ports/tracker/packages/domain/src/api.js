// The tracker API's client. In the browser a request goes to the page's own origin with its cookie; on the server it
// goes to the rendering request's origin, carrying that request's cookie, so a server render sees what the signed-in
// user would. A failure is one of the declared error classes, named by the server's `error` field.
import { getRequestEvent, isServer } from "@solidjs/web";

const named = name => class extends Error { constructor(message) { super(message); this.name = name; } };
export const Unauthorized = named("Unauthorized");
export const Forbidden = named("Forbidden");
export const NotFound = named("NotFound");
export const Invalid = named("Invalid");
export const ServerError = named("ServerError");
export const Conflict = named("Conflict");
const classes = { Unauthorized, Forbidden, NotFound, Invalid, ServerError, Conflict };
// an issue id is a positive safe integer; anything else names no issue and is never sent
const isId = id => Number.isSafeInteger(id) && id > 0;

async function call(method, path, body) {
  let url = path;
  const headers = { "content-type": "application/json" };
  if (isServer) {
    const request = getRequestEvent()?.request;
    if (!request) throw new ServerError("no request to answer for");
    url = new URL(path, request.url).href;
    const cookie = request.headers.get("cookie");
    if (cookie) headers.cookie = cookie;
  }
  let res;
  try {
    res = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), credentials: "same-origin" });
  } catch (e) {
    throw new ServerError(`the server did not answer (${e?.message ?? e})`);
  }
  const data = await res.json().catch(() => ({ error: "ServerError", message: `status ${res.status}` }));
  if (!res.ok) throw new (classes[data.error] ?? ServerError)(data.message ?? `status ${res.status}`);
  return data;
}

const query = params => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== "" && v !== null) s.set(k, String(v));
  const text = s.toString();
  return text ? "?" + text : "";
};

export async function fetchMe() {
  try { return await call("GET", "/api/me"); }
  catch (e) { if (e instanceof Unauthorized) return null; throw e; }
}
export const fetchProjects = () => call("GET", "/api/projects");
export const fetchIssues = (project, q, status, page) =>
  call("GET", `/api/projects/${encodeURIComponent(project)}/issues${query({ q, status, page: page > 1 ? page : undefined })}`);
export const fetchIssue = async id => {
  if (!isId(id)) throw new NotFound("no such issue");
  return call("GET", `/api/issues/${id}`);
};
export const login = name => call("POST", "/api/login", { name });
export const logout = async () => { await call("POST", "/api/logout", {}); };
export const createIssue = (project, id, title) => call("POST", `/api/projects/${encodeURIComponent(project)}/issues`, { id, title });
export const patchIssue = (id, change) => call("PATCH", `/api/issues/${id}`, change);
export const moveIssue = (id, before) => call("POST", `/api/issues/${id}/move`, { before });
export const eventsUrl = project => `/api/events?project=${encodeURIComponent(project)}`;
export const parseId = text => /^[1-9][0-9]*$/.test(text) && isId(Number(text)) ? Number(text) : NaN;
