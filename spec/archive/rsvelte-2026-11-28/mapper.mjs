// A content mapper for native TypeScript 7.1 (the protocol rsvelte's crates/languages/typescript/content_mapper serves):
// JSON-RPC 2.0 over stdio with Content-Length headers; `transform` answers a file's projection from a precomputed store
// named by contentMappers[].options.projections. Spike only.
import { readFileSync, appendFileSync } from "node:fs";

const projects = new Map(), stores = new Map();
const log = process.env.RX_MAPPER_LOG;
let buf = Buffer.alloc(0);
const send = (id, body) => {
  const text = JSON.stringify({ jsonrpc: "2.0", id, ...body });
  process.stdout.write(`Content-Length: ${Buffer.byteLength(text)}\r\n\r\n${text}`);
};
const handle = msg => {
  const { id, method, params } = msg;
  if (log) appendFileSync(log, `${method} ${params?.fileName ?? ""}\n`);
  if (method === "initialize") return send(id, { result: { positionEncoding: "utf-8", diagnosticSource: "rx-projection" } });
  if (method === "openProject") { projects.set(params.projectHandle, params.options); return send(id, { result: { configIdentity: "" } }); }
  if (method === "closeProject") { projects.delete(params.projectHandle); return send(id, { result: null }); }
  if (method === "transform") {
    const options = projects.get(params.projectHandle);
    try {
      if (!options?.projections) throw new Error("no store");
      if (!stores.has(options.projections)) stores.set(options.projections, JSON.parse(readFileSync(options.projections, "utf8")));
      const p = stores.get(options.projections).files[params.fileName];
      if (!p) throw new Error("no projection for the file");
      if (p.source !== params.content) throw new Error("projection source does not match the native input");
      return send(id, { result: { extension: p.extension, text: p.text, mappings: p.mappings } });
    } catch (e) {
      if (log) appendFileSync(log, `error ${params.fileName}: ${e.message}\n`);
      return send(id, { error: { code: -32603, message: `${params.fileName}: ${e.message}` } });
    }
  }
  send(id, { error: { code: -32601, message: `unknown method ${method}` } });
};
process.stdin.on("data", chunk => {
  buf = Buffer.concat([buf, chunk]);
  for (;;) {
    const head = buf.indexOf("\r\n\r\n");
    if (head < 0) return;
    const m = /Content-Length:\s*(\d+)/i.exec(buf.subarray(0, head).toString());
    const len = Number(m[1]);
    if (buf.length < head + 4 + len) return;
    const body = buf.subarray(head + 4, head + 4 + len).toString("utf8");
    buf = buf.subarray(head + 4 + len);
    handle(JSON.parse(body));
  }
});
