// The Formisch app: upstream @formisch/solid 1.3.0 (its Solid 2 build, /v2) and valibot 1.6.0 through rx-types/
// (reviewed) or MO-8l's drafts (generated); the app's own api.js through api.d.rx or its types-only draft.
export default {
  title: "Formisch (upstream @formisch/solid 1.3.0, /v2)",
  library: "formisch",
  entries: ["main.rx"],
  // client-rendered: Formisch's Solid 2 build calls a client-only API of @solidjs/web when it loads, so it cannot be
  // imported by a server render (an upstream limit, recorded in the report)
  spa: true,
  boundaries: { "@formisch/solid/v2": "js-package", "valibot": "js-package", "./api.js": "js-local" },
  async drive(h) {
    const base = await h.serve();
    const page = await h.open(base);
    const t = sel => h.text(page, sel);
    const val = sel => page.inputValue(sel).catch(() => "?");
    h.check("mount: the form shows the loaded profile", await h.until(async () => (await val(".name")) === "Ann" && (await val(".email")) === "ann@example.com"), await t("#app"));
    h.check("mount: two tags and the initials preview", await h.until(async () => (await page.locator(".tag").count()) === 2 && (await t(".preview")) === "A"), await t("#app"));
    await page.fill(".name", "A");
    await page.click(".submit");
    h.check("validate: a short name is refused on submit, nothing is saved", await h.until(async () => /At least 2/.test(await t(".name-err"))) && (await page.evaluate(() => globalThis.__profiles.saves.length)) === 0, await t("form"));
    await page.fill(".name", "Ann Lee");
    h.check("dirty: an edit marks the form dirty and the preview follows", await h.until(async () => /unsaved/.test(await t(".dirty")) && (await t(".preview")) === "AL"), await t(".dirty") + " " + await t(".preview"));
    await page.click(".add-tag");
    await page.locator(".tag").nth(2).fill("lead");
    await page.locator(".up").nth(2).click();
    h.check("array: a tag is added and moved up", await h.until(async () => (await page.locator(".tag").nth(1).inputValue().catch(() => "")) === "lead"), await t("ol"));
    await page.locator(".drop").nth(0).click();
    h.check("array: the first tag is removed", await h.until(async () => (await page.locator(".tag").count()) === 2 && (await page.locator(".tag").nth(0).inputValue().catch(() => "")) === "lead"), await t("ol"));
    await page.click(".submit");
    h.check("submit: the save lands, the form resets clean, the app hears of it", await h.until(async () => /^saved$/.test(await t(".status")) && /no changes/.test(await t(".dirty")) && /last saved: Ann Lee/.test(await t(".last"))), await t("#app"));
    const saved = await page.evaluate(() => JSON.stringify(globalThis.__profiles.saves.at(-1)?.data));
    h.check("submit: the server got the edited values in order", saved === JSON.stringify({ name: "Ann Lee", email: "ann@example.com", tags: [{ label: "lead" }, { label: "ops" }] }), saved);
    await page.fill(".email", "taken@example.com");
    await page.click(".submit");
    h.check("refusal: the server's refusal shows on the email field", await h.until(async () => /is taken/.test(await t(".email-err")) && /is taken/.test(await t(".status"))), await t("#app"));
    await page.click(".example");
    h.check("setInput: the example button fills the name", await h.until(async () => (await val(".name")) === "Example Person"), await val(".name"));
    await page.click(".p2");
    h.check("identity: another profile gets its own form with its own values", await h.until(async () => (await val(".name")) === "Bo" && (await page.locator(".tag").count()) === 1 && /no changes/.test(await t(".dirty")) && (await t(".status")) === ""), await t("#app"));
    await page.click(".p1");
    h.check("identity: back on the first profile, the form shows what was saved", await h.until(async () => (await val(".name")) === "Ann Lee" && (await val(".email")) === "ann@example.com"), await t("#app"));
  },
};
