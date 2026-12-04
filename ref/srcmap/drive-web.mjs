// The browser runtime's half of drive.mjs: a program of cases/ built for the universal target over ref/'s string
// renderer (ref/compile/string-renderer.ts, as ref/compile/run.ts runs one in Node), on @reactivescript/runtime's
// browser build (--conditions=browser --conditions=development: Solid's DEV, the dev-only reports of rt-web.ts).
// `next`: a second build of the program, given to the runtime's hot replacement (14 DEV-3f) after the first mounts.
//   node --enable-source-maps --conditions=browser --conditions=development drive-web.mjs renderer.ts main.rx.mjs [next.rx.mjs]
import { pathToFileURL } from "node:url";
const said = { thrown: [], error: [], warn: [] };
const entry = e => ({ message: String(e?.message ?? e), stack: String(e?.stack ?? "") });
for (const k of ["error", "warn"]) console[k] = (...a) => { const e = a.find(x => x instanceof Error); said[k].push({ message: a.map(x => x instanceof Error ? x.message : String(x)).join(" "), stack: e?.stack ?? new Error("reported").stack }); };
process.on("uncaughtException", e => said.thrown.push(entry(e)));
process.on("unhandledRejection", e => said.thrown.push(entry(e)));
const [rendererPath, mainPath, nextPath] = process.argv.slice(2);
const R = await import(pathToFileURL(rendererPath).href);
const { createApp, hot, flush } = await import("@reactivescript/runtime");
const main = (await import(pathToFileURL(mainPath).href)).default;
const app = createApp({ root: null });
const h = { data: {}, invalidate: () => {} };
try {
  R.render(nextPath ? hot(main, h)(app) : main(app), R.createElement("div")); flush();
  await new Promise(r => setTimeout(r, 200)); flush();
  if (nextPath) { hot((await import(pathToFileURL(nextPath).href)).default, h); flush(); }
} catch (e) { said.thrown.push(entry(e)); }
await new Promise(r => setTimeout(r, 300));
if (app.asyncError) said.thrown.push(entry(app.asyncError));   // what an action failed with (AC-1: its promise is caught)
process.stdout.write(JSON.stringify(said) + "\n");
process.exit(0);
