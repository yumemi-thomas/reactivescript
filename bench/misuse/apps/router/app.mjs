// The TanStack Router app: upstream @tanstack/solid-router 2.0.0-rc.12 through rx-types/ (reviewed) or MO-8l's draft
// (generated); the app's own people.js through people.d.rx (reviewed) or its types-only draft. Client-rendered (SPA).
export default {
  title: "TanStack Router (upstream @tanstack/solid-router 2.0.0-rc.12)",
  library: "router",
  entries: ["main.rx"],
  spa: true,
  boundaries: { "@tanstack/solid-router": "js-package", "./people.js": "js-local" },
  async drive(h) {
    const base = await h.serve();
    const page = await h.open(base, "/");
    const t = sel => h.text(page, sel);
    h.check("home: the root layout and the index route render", await h.until(async () => /Directory/.test(await t("main"))), await t("#app"));
    await page.click(".nav-people");
    h.check("people: the loader's list renders", await h.until(async () => /4 found/.test(await t(".found"))), await t("main"));
    await page.fill(".q", "an");
    h.check("search: typing writes the URL's search and the loader refetches", await h.until(async () => /1 found/.test(await t(".found")) && /q=an/.test(page.url())), `${await t("main")} @ ${page.url()}`);
    await page.click("a.person");
    h.check("person: a link with params opens the person page", await h.until(async () => (await t(".name")) === "Ann" && /\/people\/1/.test(page.url())), await t("main"));
    await page.goBack();
    h.check("back: history restores the search (and the list for it)", await h.until(async () => /1 found/.test(await t(".found")) && (await page.inputValue(".q").catch(() => "")) === "an"), await t("main"));
    await page.click(".nav-people"); await h.until(async () => /4 found/.test(await t(".found")));
    await page.goBack();
    h.check("back: the people page's history listener counts a back while it is open", await h.until(async () => /1 found/.test(await t(".found")) && /^[1-9]\d* back$/.test(await t(".backs"))), await t("main"));
    h.check("cleanup: no history listener outlives the people page", await page.evaluate(() => globalThis.__dir.listeners) <= 1, await page.evaluate(() => globalThis.__dir.listeners));
    await page.goto(base + "/people/2"); await page.waitForFunction(() => window.__mounted, null, { timeout: 5000 }).catch(() => {});
    h.check("deep link: a person's URL renders that person", await h.until(async () => (await t(".name")) === "Bo"), await t("main"));
    await page.fill(".draft", "Bob");
    await page.click(".save");
    h.check("rename: the save lands and the page shows the new name", await h.until(async () => (await t(".name")) === "Bob" && /saved/.test(await t(".note"))), await t("main"));
    await page.click(".nav-ann");
    h.check("navigate: a param change shows the other person", await h.until(async () => (await t(".name")) === "Ann" && (await t(".role")) === "engineer, #1"), await t("main"));
    h.check("navigate: the other person's page does not keep the previous draft's note", await h.until(async () => (await t(".note")) === ""), await t(".note"));
    await page.click(".nav-nobody");
    h.check("not found: a missing person shows the error at the root's boundary", await h.until(async () => /no person 9/.test(await t("#app"))), await t("#app"));
    await page.click(".nav-admin");
    h.check("guard: the admin page redirects to sign-in when signed out", await h.until(async () => /\/login/.test(page.url()) && /Sign in/.test(await t("main"))), `${await t("main")} @ ${page.url()}`);
    await page.click(".signin");
    h.check("sign in: lands on the admin page", await h.until(async () => /\/admin/.test(page.url()) && /Admin/.test(await t("main"))), `${await t("main")} @ ${page.url()}`);
    await page.click(".signout");
    h.check("sign out: back home", await h.until(async () => /Directory/.test(await t("main"))), await t("main"));
    await page.goto(base + "/nowhere"); await page.waitForFunction(() => window.__mounted, null, { timeout: 5000 }).catch(() => {});
    h.check("not found route: an unknown URL renders the root's notFoundComponent", await h.until(async () => /nothing here/.test(await t("#app"))), await t("#app"));
  },
};
