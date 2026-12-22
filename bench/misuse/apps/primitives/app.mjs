// The Solid Primitives app: upstream @solid-primitives packages (event-listener 3, resize-observer 4, timer 2, keyboard 2,
// scheduled 2, media 4, intersection-observer 3, active-element 3) through rx-types/ (reviewed) or MO-8l's drafts
// (generated); the app's own notes.js through notes.d.rx or its types-only draft.
const pkgs = ["event-listener", "resize-observer", "timer", "keyboard", "scheduled", "media", "intersection-observer", "active-element"];
export default {
  title: "Solid Primitives (upstream @solid-primitives/*)",
  library: "primitives",
  entries: ["main.rx"],
  spa: true,
  boundaries: { ...Object.fromEntries(pkgs.map(p => [`@solid-primitives/${p}`, "js-package"])), "./notes.js": "js-local" },
  async drive(h) {
    const base = await h.serve();
    const page = await h.open(base);
    await page.setViewportSize({ width: 1000, height: 700 });
    const t = sel => h.text(page, sel);
    const titles = async () => (await page.locator(".note").allTextContents()).join(",");
    const db = f => page.evaluate(f);
    h.check("mount: the first page of notes", await h.until(async () => (await page.locator(".note").count()) >= 5), await titles());
    await new Promise(r => setTimeout(r, 250));
    h.check("intersection: nothing more is loaded before the list's end is in view", (await page.locator(".note").count()) === 5, await page.locator(".note").count());
    h.check("media: a wide viewport lays out wide", await h.until(async () => (await t(".layout")) === "wide"), await t(".layout"));
    h.check("timer: the session clock runs", await h.until(async () => (await t(".clock")) === "running"), await t(".clock"));
    await page.locator(".list").evaluate(el => { el.scrollTop = el.scrollHeight; });
    h.check("intersection: scrolling the list's end into view loads more", await h.until(async () => (await page.locator(".note").count()) >= 10), await page.locator(".note").count());
    const before = await db(() => globalThis.__notes.fetches.length);
    await page.locator(".search").pressSequentially("apr", { delay: 20 });
    h.check("debounce: typing a search asks once, after the typing stops", await h.until(async () => /^apricot/.test(await titles()) && !/apple/.test(await titles())) && (await db(() => globalThis.__notes.fetches.filter(f => f.query === "a" || f.query === "ap").length)) === 0, JSON.stringify(await db(() => globalThis.__notes.fetches.slice(-4))) + " before " + before);
    await page.locator(".open").first().click();
    h.check("editor: opening a note shows its body", await h.until(async () => (await page.inputValue(".body").catch(() => "")) === "note 4"), await t("body"));
    h.check("resize: the editor is measured", await h.until(async () => /^measured \d+/.test(await t(".width"))), await t(".width"));
    const w1 = await t(".width");
    await page.setViewportSize({ width: 500, height: 700 });
    h.check("media: a narrow viewport lays out compact", await h.until(async () => (await t(".layout")) === "compact"), await t(".layout"));
    await page.locator(".body").evaluate(el => { el.style.width = "200px"; });
    h.check("resize: a resized editor is measured again", await h.until(async () => (await t(".width")) !== w1 && /measured 2\d\d/.test(await t(".width"))), w1 + " → " + await t(".width"));
    await page.setViewportSize({ width: 1000, height: 700 });
    await page.locator(".body").focus();
    h.check("active element: focus in the editor shows editing", await h.until(async () => (await t(".focus")) === "editing"), await t(".focus"));
    await page.locator(".search").focus();
    h.check("active element: focus elsewhere shows idle", await h.until(async () => (await t(".focus")) === "idle"), await t(".focus"));
    await page.locator(".body").fill("note 4 edited");
    h.check("editor: an edit is unsaved", await h.until(async () => (await t(".state")) === "unsaved"), await t(".state"));
    await page.keyboard.press("Control+s");
    h.check("shortcut: Ctrl+S saves the edit", await h.until(async () => (await db(() => JSON.stringify(globalThis.__notes.saves.at(-1)))) === JSON.stringify({ id: 4, body: "note 4 edited" })), await db(() => JSON.stringify(globalThis.__notes.saves)));
    h.check("timer: the saved flash shows, then clears", await h.until(async () => (await t(".state")) === "saved") && await h.until(async () => (await t(".state")) === ""), await t(".state"));
    await page.evaluate(() => { globalThis.__notes.conflict = true; });
    await page.locator(".body").fill("note 4 again");
    await page.keyboard.press("Control+s");
    h.check("save: a refused save says why", await h.until(async () => /someone else/.test(await t(".error"))), await t("body"));
    await page.locator(".body").blur();
    await page.keyboard.press("Escape");
    h.check("shortcut: Escape closes the editor", await h.until(async () => (await page.locator(".body").count()) === 0), await t("body"));
    for (const i of [1, 0, 1]) { await page.locator(".open").nth(i).click(); await h.until(async () => (await page.locator(".body").count()) === 1); await page.keyboard.press("Escape"); await h.until(async () => (await page.locator(".body").count()) === 0); }
    h.check("listener: opening and closing editors leaves no bus listener behind", await h.until(async () => (await db(() => globalThis.__notes.busListeners ?? 0)) === 0), await db(() => globalThis.__notes.busListeners));
    await page.locator(".open").nth(1).click();
    await h.until(async () => (await page.locator(".body").count()) === 1);
    await page.evaluate(() => { globalThis.__notes.fire?.(); });
    h.check("listener: a reload on the bus reaches the open editor once", await h.until(async () => (await t(".reloads")) === "reloads 1"), await t(".reloads"));
    h.check("identity: another note's editor starts from that note", (await page.inputValue(".body").catch(() => "")) === "note 8", await page.inputValue(".body").catch(() => "?"));
    await page.evaluate(() => window.dispatchEvent(new Event("offline")));
    h.check("event listener: going offline shows the banner", await h.until(async () => (await page.locator(".offline").count()) === 1), await t("header"));
    await page.evaluate(() => window.dispatchEvent(new Event("online")));
    h.check("event listener: back online hides it", await h.until(async () => (await page.locator(".offline").count()) === 0), await t("header"));
  },
};
