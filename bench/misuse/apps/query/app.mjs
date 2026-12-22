// The TanStack Query app: upstream @tanstack/solid-query 6.0.0-rc.6 through rx-types/ (reviewed) or MO-8l's draft
// (generated); the app's own api.js through api.d.rx (reviewed) or its types-only draft (generated).
export default {
  title: "TanStack Query (upstream @tanstack/solid-query 6.0.0-rc.6)",
  library: "query",
  entries: ["main.rx"],
  boundaries: { "@tanstack/solid-query": "js-package", "./api.js": "js-local" },
  /** The behaviour a working app has: server render, hydration, then a person using it. Each check is named; a case's
   *  runtime outcome is the checks that fail (and the problems reported) that the control does not have. */
  async drive(h) {
    const r = await h.ssr("/");
    h.check("ssr: the server renders without error", !r.error, String(r.error?.stack ?? r.error ?? "").slice(0, 300));
    h.check("ssr: the server renders the list and the picked todo", /milk/.test(r.text) && /eggs/.test(r.text) && /open/.test(r.text), r.text.slice(0, 300));
    const base = await h.serve({ ssr: true });
    const page = await h.open(base);
    const t = sel => h.text(page, sel);
    h.check("hydrate: the list shows three todos", await h.until(async () => /3 shown/.test(await t(".count"))), await t("#app"));
    h.check("hydrate: the detail shows the first todo", await h.until(async () => (await t(".title")) === "milk"), await t(".detail"));
    const hydrationProblems = h.problems.filter(p => /hydrat|mismatch/i.test(p));
    h.check("hydrate: no hydration mismatch", hydrationProblems.length === 0, hydrationProblems);
    await page.click(".work");
    h.check("filter: the work tag shows one todo (report)", await h.until(async () => /1 shown/.test(await t(".count")) && /report/.test(await t(".list"))), await t(".list") + " / " + await t(".count"));
    await page.click(".all");
    h.check("filter: back to all shows three", await h.until(async () => /3 shown/.test(await t(".count"))), await t(".count"));
    await page.click("li[data-id='2'] .pick");
    h.check("pick: the detail follows the picked todo (eggs)", await h.until(async () => (await t(".title")) === "eggs" && (await t(".state")) === "done"), await t(".detail"));
    await page.fill(".draft", "eggs!");
    await page.click(".rename");
    h.check("rename: the detail shows the saved title and the message", await h.until(async () => (await t(".title")) === "eggs!" && /saved eggs!/.test(await t(".msg"))), await t(".detail"));
    h.check("rename: the list is invalidated and shows the new title", await h.until(async () => /eggs!/.test(await t(".list"))), await t(".list"));
    await page.click("li[data-id='3'] .pick");
    h.check("pick: another todo's detail starts fresh (no draft, no message of the last one)", await h.until(async () => (await t(".title")) === "report" && (await t(".msg")) === "" && (await page.inputValue(".draft")) === ""), await t(".detail") + " / draft " + await page.inputValue(".draft").catch(() => "?"));
    await page.click("li[data-id='1'] .done");
    h.check("toggle: the server's toggle shows in the list after the refetch", await h.until(async () => (await t("li[data-id='1'] .done")) === "done"), await t(".list"));
    await page.click("li[data-id='1'] .pick");
    h.check("toggle: the detail of a toggled todo is not stale after picking it", await h.until(async () => (await t(".title")) === "milk" && (await t(".state")) === "done"), await t(".detail"));
    await page.fill(".new", "bread");
    await page.click(".add");
    h.check("add: the new todo appears and the input clears", await h.until(async () => /bread/.test(await t(".list")) && (await page.inputValue(".new")) === ""), await t(".list") + " / input " + await page.inputValue(".new").catch(() => "?"));
    await page.click(".add");
    h.check("add: an empty title shows the server's refusal", await h.until(async () => /a title is required/.test(await t(".problem"))), await t(".problem"));
    await page.click(".missing");
    h.check("missing: a todo that does not exist shows its error", await h.until(async () => /no todo 99/.test(await t(".detail"))), await t(".detail"));
    h.check("busy: the sync indicator settles to idle", await h.until(async () => (await t(".busy")) === "idle"), await t(".busy"));
  },
};
