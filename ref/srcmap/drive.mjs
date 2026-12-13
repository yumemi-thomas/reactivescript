// Runs one compiled program of cases/ on the server runtime (as compiler/test/drafts.mjs does) and prints, as one JSON
// line, what it threw and what it reported on the console, each with its stack — read with --enable-source-maps, so
// the stack's frames of a compiled module are its `.rx` lines. Run by run.mjs, in a copy of the case: node
// --enable-source-maps [--conditions=development] drive.mjs main.rx.mjs
import { pathToFileURL } from "node:url";
const said = { thrown: [], error: [], warn: [] };
const entry = e => ({ message: String(e?.message ?? e), stack: String(e?.stack ?? "") });
for (const k of ["error", "warn"]) console[k] = (...a) => { const e = a.find(x => x instanceof Error); said[k].push({ message: a.map(x => x instanceof Error ? x.message : String(x)).join(" "), stack: e?.stack ?? new Error("reported").stack }); };
process.on("uncaughtException", e => said.thrown.push(entry(e)));
process.on("unhandledRejection", e => said.thrown.push(entry(e)));
const { createApp } = await import("@reactivescript/runtime");
const main = (await import(pathToFileURL(process.argv[2]).href)).default;
const app = createApp({ request: new Request("http://x/") });
await new Promise(done => {
  try { app.stream(main(app), { write: () => {}, end: done }); } catch (e) { said.thrown.push(entry(e)); done(); }
  setTimeout(done, 1500);
});
await new Promise(r => setTimeout(r, 300));   // what a handler run after the mount (cases' `Later`) does
if (app.asyncError) said.thrown.push(entry(app.asyncError));
process.stdout.write(JSON.stringify(said) + "\n");
process.exit(0);
