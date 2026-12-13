// @solidjs/router 2.0's data layer over `.rx` server fns, in Solid's start mode (bench/tasks/start-mode's app with the
// server-function pass on): reads wrapped in the router's cache where they are declared, `export getPerson =
// query(server fn (id: string) { … }, "person")` (12 SF-1d), imported by a layout and a page, and an action that writes
// through a plain server fn and then revalidates both by their keys, `revalidate([getPeople.key, getPerson.keyFor(id)])`.
// Found by the second newcomer test (2026-11-29): the runtime stood a server fn of its own in front of what `query`
// answered, so `keyFor` was not there (the action threw; `key` was undefined, and revalidate(undefined) revalidates every
// key) and its first answer was kept while asked — a revalidation refetched the first time in a session, then never.
import { execFileSync, spawn } from "node:child_process";
import path from "node:path";

const PAGE = "src/routes/(app)/people/[id].rx", LAYOUT = "src/routes/(app).rx", API = "src/api.rx";
const listening = (child, re) => new Promise((resolve, reject) => { child.stdout.on("data", d => { const m = re.exec(String(d)); if (m) resolve(Number(m[1])); }); child.on("exit", c => reject(new Error(`server exited ${c}`))); });
export default {
  title: "@solidjs/router 2.0's cache over .rx server fns (start mode): a query exported from an .rx module keeps its key and keyFor, and an action's revalidate asks the layout's and the page's questions again, every time",
  entries: [LAYOUT, "src/App.rx", PAGE],
  host: true,   // the manifest imports each route file's page (?rx-page), and start mode the root: src/host.d.rx says where
  prepare(dir) { execFileSync(process.execPath, [path.join(dir, "../../node_modules/vite/bin/vite.js"), "build"], { cwd: dir, stdio: ["ignore", "ignore", "pipe"], env: { ...process.env, RX_TYPECHECK: "0" } }); },
  types: [
    { name: "what `query` answers keeps its members in the importer: keyFor takes the server fn's parameters", file: PAGE, edit: ["getPerson.keyFor(id)", "getPerson.keyFor(1)"], expect: /TS2345/ },
    { name: "…and has no member the router does not give it", file: PAGE, edit: ["getPeople.key,", "getPeople.keys,"], expect: /TS2551|TS2339/ },
    { name: "the server fn's answer keeps its type through the cache", file: PAGE, edit: ["rank {person.rank}", "rank {person.level}"], expect: /TS2339/ },
  ],
  bad: [
    { name: "revalidate called while the page computes", file: PAGE, edit: ['<p class="status">{status}</p>', '<p class="status">{status}{revalidate(getPeople.key)}</p>'], expect: "IO_IN_REACTIVE" },
    { name: "the write's failure not caught: the action rejects with no one to show it", file: PAGE, edit: ["    try {\n      let rank = await promote(id)\n      revalidate([getPeople.key, getPerson.keyFor(id)])\n      status := \"promoted to \" + str(rank)\n    } catch (e) {\n      status := \"failed: \" + e.message\n    }", "    let rank = await promote(id)\n    revalidate([getPeople.key, getPerson.keyFor(id)])\n    status := \"promoted to \" + str(rank)"], expect: "UNCAUGHT_ACTION_FAILURE" },
    { name: "the server fn writes a server-only database from the router's cache: a read the router may ask again is io", file: API, edit: ["let p = await dbPerson(id)", "let p = await dbPerson(id)\n  let bumped = await dbPromote(id)"], expect: "IO_IN_REACTIVE" },
  ],
  async run(h) {
    const server = spawn(process.execPath, ["dist/server/node.js"], { cwd: h.dir, env: { ...process.env, PORT: "0", HOST: "127.0.0.1" } });
    try {
      const base = `http://127.0.0.1:${await listening(server, /Listening on http:\/\/[^:]+:(\d+)/)}`;
      const page = await h.page();
      const gets = [];
      page.on("request", r => { if (r.method() === "GET" && r.url().includes("/_server")) gets.push(r.url()); });
      const text = async () => ((await page.textContent("body")) ?? "").replace(/\s+/g, " ").trim();
      await page.goto(base + "/people/1");
      h.check("served and hydrated: the page's row and the layout's list, read on the server", await h.until(async () => /Ann \(1\)/.test(await text()) && /rank 1, read \d+×/.test(await text())), await text());
      // revalidate by a key's text, from a handler, twice: the layout's question is asked again each time (the bug: the
      // runtime's flight answered every ask after the first revalidation, without calling the cache)
      const reads = async () => Number((/list read (\d+)×/.exec(await text()) ?? [])[1]);
      for (const n of [1, 2]) {
        const was = await reads();
        await page.click("button.again");
        h.check(`revalidate("people") from a handler, ${n === 1 ? "once" : "twice"}: the layout's list asked again`, await h.until(async () => await reads() === was + 1), await text());
      }
      // three promotions in a row: each one's revalidate asks both questions again (the bug: the first did, no later one)
      for (const n of [2, 3, 4]) {
        const from = gets.length;
        await page.click("button.promote");
        h.check(`promotion ${n - 1}: the page's row asked again after the action's revalidate (getPerson.keyFor)`, await h.until(async () => new RegExp(`rank ${n},`).test(await text()) && new RegExp(`promoted to ${n}`).test(await text())), await text());
        h.check(`promotion ${n - 1}: the layout's list asked again (getPeople.key)`, await h.until(async () => new RegExp(`Ann \\(${n}\\)`).test(await text())), await text());
        h.check(`promotion ${n - 1}: each by a request to the server`, gets.slice(from).some(u => /getPerson/.test(u)) && gets.slice(from).some(u => /getPeople/.test(u)), gets.slice(from));
      }
      // a client navigation to the other row, and back: the router's cache answers what is fresh
      await page.click("a.row[href='/people/2']");
      h.check("navigating to another row reads it", await h.until(async () => /^.*Bo.*rank 1/.test(await text())), await text());
      const from = gets.length;
      await page.click("button.promote");
      h.check("an action on that row revalidates that row's key", await h.until(async () => /rank 2,/.test(await text()) && /Bo \(2\)/.test(await text())), await text());
      h.check("…with a request for it", gets.slice(from).some(u => /getPerson/.test(u)), gets.slice(from));
      h.check("no console errors or warnings", h.problems.filter(p => !/Failed to load resource/.test(p)).length === 0, h.problems);
    } finally { server.kill(); }
  },
};
